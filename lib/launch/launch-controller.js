// @ts-check
'use strict';

// The state machine of launching a launcher/game: starting a launch, bringing the launcher back on every exit path, and the ways to
// stop a launch (cancel, PS + Select). Its parts: the spawned child (launch-child.js), the window hiding/covering
// (launch-window.js), the session record (launch-session.js), watching a process we did not spawn (external-process-watch.js), the return
// itself (launch-return.js), the PS + Select force close (launch-force-close.js). Gotchas: the `steam` wrapper's `exit 0`, a stale child's
// events. Does not know Electron/IPC: the caller passes `sendToRenderer`, a `getWindow()` getter and callbacks;
// `spawn`, the window and the timers are injectable (`test/launch/launch-controller.test.js`).
// Background: docs/dev/launching.md#the-launch-state-machine

const { spawn: realSpawn } = require('child_process');
const { sessionEnv } = require('../exec.js');
const { isSteamLauncher } = require('../launchers/steam-library.js');
const { LAUNCH_TIMINGS } = require('../timings.js');
const { createLaunchChild } = require('./launch-child.js');
const { createLaunchWindowControl } = require('./launch-window.js');
const { createLaunchSession } = require('./launch-session.js');
const { createExternalProcessWatch } = require('./external-process-watch.js');
const { createLaunchReturn } = require('./launch-return.js');
const { createLaunchForceClose } = require('./launch-force-close.js');
const { handsOverToClient } = require('./launch-specs.js');
const { isSameProcess } = require('../proc/proc-stat.js');

// The state machine's timers (blur guard, hide fallback, bring back, quick exit, external-PID watch) — values +
// meaning in `LAUNCH_TIMINGS` of lib/timings.js; `createLaunchController({ timings })` may override them (tests).
const DEFAULT_TIMINGS = LAUNCH_TIMINGS;

// The launched child's env: the launcher starts under the systemd/udev-triggered watcher, where the Wayland/D-Bus session variables
// may be missing — `sessionEnv({ full })` of `lib/exec.js` fills them in (the base Wayland trio + the D-Bus/desktop/XAUTHORITY extras
// needed to spawn a game).
function childEnv() {
    return sessionEnv({ full: true });
}

function createLaunchController(deps) {
    const {
        getWindow,              // () => BrowserWindow | null (the window may be recreated)
        log,                    // (msg) => void
        sendToRenderer,         // (channel, payload) => void (guarded)
        recordUsage,            // (appId, name?, romPath?) => void  (`extra.name` / `extra.romPath` of spawnGame)
        recordUsageDuration = () => null, // (appId, ms) => total ms | null  (in bringToFront(), the session length)
        todayPlaytimeMs = () => null,     // () => today's total playtime in ms (the measure of the playtime reminder)
        recordRecentGame,       // (meta) => boolean  (did it write — if true the caller pushes)
        invalidateRecent,       // (appId|null) => void (clears the derived "recently played" cache — the closed session's appId, so only the affected source is invalidated)
        launchersPayload,       // () => a running-changed / app payload
        onLauncherShown,        // () => void (e.g. start the "● RUNNING" poller)
        onLauncherHidden,       // () => void (the launcher is out of the app's way — behind it or hidden; e.g. stop the poller)
        onLaunchSequenceStart = () => {}, // () => void (a launch started — the main window hands over the screen)
        onLaunchSequenceEnd = () => {},   // () => void (the launcher is back — the foreground guard is armed again)
        onSessionReturned = () => {},     // (appId|null) => void (the launcher is back over a closed session — its app id; launch-return.js)
        ensureFront = () => {},           // () => void (after `bringToFront`: make sure the window did get the focus — main: the guard's forced check)
        takeFocus = () => {},             // (reason) => void (take the focus now if visible + unfocused — main: the guard's `raise`)
        activateWindow,         // (query, opts?) => Promise<boolean> (KWin WindowsRunner)
        canActivateWindows = () => false, // () => boolean — can this desktop activate a foreign window at all (lib/window/window-activate.js)
        raiseSteamBigPicture,   // () => Promise<void>
        killFlatpakApp = async () => false, // (flatpakId) => Promise<boolean> — for `cancelLaunch()`
        forceClose = null,      // { terminate, forceKill } of lib/launch/force-close.js — for `forceCloseSession()` (PS + Select)
        isFlatpakInstalled = async () => null, // (appId) => Promise<boolean|null> — to find the reason of a quick exit
        onTargetFailed = () => {}, // (cmd, args) => void — a launch failed at once (spawn error / quick exit): its program is checked again
        debugChild = false,     // log the child's stdout/stderr
        spawn = realSpawn,      // injectable for tests
        scopeLaunch,            // (launch) => { cmd, args, unit } — the native program's own systemd scope (./launch-scope.js `wrap`)
        handoff = null,         // the session handed over to a restarted launcher (./session-handoff.js) — null: none (tests)
        timings,                // overrides of DEFAULT_TIMINGS (tests: short values)
        // MONOTONIC clock for every elapsed-time measurement: the wall clock (`Date.now()`) would count suspend time as playtime,
        // and a clock adjustment (NTP) could cause a false timeout.
        now = () => performance.now(),
    } = deps;
    const T = { ...DEFAULT_TIMINGS, ...(timings || {}) };

    // The parts (see the header) get the same merged timers and clock.
    // Stepping behind the app = the game has the screen: from now on, whatever of the launcher shows is the way back — the loading screen
    // turns "returning" (no "STARTING…", no cancel) already, so the moment the game's window goes, that is what the user sees.
    const windowControl = createLaunchWindowControl({
        getWindow, onLauncherHidden, onSteppedBehind: () => sendToRenderer('launcher-returning'), timings: T, now,
    });
    const { hideLauncherNow, stepBehindApp, scheduleLauncherHide, cancelLauncherHide } = windowControl;
    const session = createLaunchSession({ now, recordUsageDuration, todayPlaytimeMs, sendToRenderer, activateWindow, log, handoff });
    // A watched external process ended → the same return as `child.on('close')` (no PID: the fallback delay).
    const externalWatch = createExternalProcessWatch({ onEnded: (delay) => scheduleBringToFront(delay), timings: T, now, log });
    // Bringing the launcher back: the one stored timer (its delay: did the app take the screen, a hand-over launch) + the return itself.
    const { scheduleBringToFront, bringToFront, setHandsOver } = createLaunchReturn({
        getWindow, sendToRenderer, windowControl, externalWatch, session, onLaunchSequenceEnd, ensureFront, invalidateRecent,
        launchersPayload, onLauncherShown, onSessionReturned, timings: T,
    });

    // ✕ on the home screen's "BACK" item: activates the running game's window, then the launcher steps behind it. No window activated:
    // where windows cannot be activated at all (GNOME) the launcher hides, so the game most likely right behind it shows; where they can
    // (KDE), no match means there is no game window (a client closed to the tray, a game tearing down) — hiding would only leave the
    // empty desktop, so the launcher stays. `{ ok, activated, hidden }`; no session → ok: false. `strict`: the renderer's own attempt to put
    // a running game back in front (launch-session.js `activate`) — never hides.
    async function resumeActiveSession({ strict = false } = {}) {
        const res = await session.activate({ strict });
        let hidden = false;
        if (res.ok) {
            if (res.activated) stepBehindApp();
            else if (!strict && !canActivateWindows()) { hideLauncherNow(); hidden = true; }
        }
        return { ...res, hidden };
    }

    // --- Controller force close of ANY launched app (PS + Select held, lib/launch/launch-force-close.js) ---
    // Its target: OUR spawned, still running child — with none, a session taken over from a crashed run (`adoptRunning`): by its PID,
    // while that is still the same process.
    /** @type {{ pid: number, starttime: string, launch: { cmd: string, args: string[] } } | null} */
    let adopted = null;
    function forceCloseTarget() {
        const own = launchChild.current();
        if (own.child || !adopted) return own;
        const { pid, starttime, launch } = adopted;
        return { child: { pid, get exitCode() { return isSameProcess(pid, starttime) ? null : 0; }, signalCode: null }, launch };
    }
    const { forceCloseSession } = createLaunchForceClose({
        current: () => forceCloseTarget(),
        onKillRequested: () => launchChild.markKillRequested(),
        forceClose, log, timings: T,
    });

    // --- Spawn lifecycle: the child itself (stale events, quick exit) is lib/launch/launch-child.js ---
    const launchChild = createLaunchChild({
        spawn, scopeLaunch, childEnv, debugChild, log, sendToRenderer, isFlatpakInstalled, killFlatpakApp, onTargetFailed, timings: T, now,
        onReturn: (delayMs) => { cancelLauncherHide(); scheduleBringToFront(delayMs); },
    });

    // A new launch while a session is still open (the launcher came back over a running game — sleep, Alt-Tab — and another one was
    // picked): the old session's playtime is booked up to now and its PID watch stopped, so neither its end nor its watch brings the
    // launcher back over the new game. Its child is no longer tracked (its events are stale ones — a switch to a running launcher spawns
    // nothing that would replace it: its exit must not bring the launcher back, PS + Select / a cancel must not stop it).
    function closeOpenSession() {
        externalWatch.clear();
        launchChild.detach();
        const { closedAppId } = session.end();
        if (!closedAppId) return;
        log(`New launch while ${closedAppId} was running — its session closed`);
        invalidateRecent(closedAppId);
    }

    // Every `launch-*` handler (lib/ipc/launch-ipc.js) calls this — for all of them the spawned process is the running app/emulator/client
    // itself, `close` = an actual exit (the Steam wrapper's early `exit 0` is the known exception). `meta`: the recently played entry;
    // `extra`: `{ env?, name?, romPath? }` — `env` on top of the child's env, `name` the game's shown name booked into `usage` (Settings →
    // Playtime), `romPath` the ROM of a shared usage entry (RetroArch).
    /** @param {import('../types.js').GameLaunch} launch */
    function spawnGame({ appId, cmd, args, meta, extra }) {
        log(`Spawning: ${cmd} ${args.join(' ')}`);
        closeOpenSession();
        adopted = null;
        setHandsOver(handsOverToClient(args));
        // The launcher does NOT leave fullscreen — it keeps covering the desktop/taskbar while loading; the launched app's window comes on top
        // because of KWin stacking, then on `blur` (or the fallback timer) we hide fully.
        onLaunchSequenceStart(); // from now on a main-window blur means "game is starting", not "something pushed in"
        // A launch from a launcher without the focus (the pad works on an unfocused window — a focus refused on the return, a dialog that
        // kept it): no `blur` would ever mark the app's arrival (only the fallback hide), and the renderer parks its input at once
        // (renderer/state.js `gameHoldsScreen`: no hold ○ cancel). Taking the focus first restores both.
        takeFocus('a launch started without the focus');
        scheduleLauncherHide();
        const name = extra && extra.name;
        const romPath = extra && extra.romPath;
        return launchChild.start({
            appId, cmd, args, env: extra && extra.env,
            onSpawned: (pid) => {
                recordUsage(appId, name, romPath);
                session.begin(appId, cmd, args, meta, name, { pid });
                if (meta && recordRecentGame(meta)) sendToRenderer('running-changed', launchersPayload()); // refresh the recently played strips
            },
        });
    }

    // Cancel a launch on the loading screen (the renderer's hold ○): if OUR spawned child is still alive, stop it (launch-child.js `stop` —
    // its later 'close' is then a stale one, no second bring-back), and the launcher comes back immediately. If the process has already
    // detached (the `steam` wrapper `exit 0`-ed, we switched to a running launcher), only the launcher comes back — we cannot stop a game
    // that is already starting; the caller reports that (`killed: false`) to the user. `{ killed }`. `beforeSpawn`: the newest request
    // never reached its spawn (lib/launch/launch-requests.js) — nothing of its own to stop: a game still running from before keeps
    // running with its session, only the loading screen goes (`app-closed` without a summary, `spawned: false` = no "may still run" toast).
    async function cancelLaunch({ beforeSpawn = false } = {}) {
        if (beforeSpawn) {
            log('Launch cancelled before its spawn — nothing to stop');
            sendToRenderer('app-closed');
            return { killed: false, spawned: false };
        }
        const killed = await launchChild.stop();
        log(`Launch cancelled (${killed ? 'the process was stopped' : 'no process to stop'})`);
        cancelLauncherHide();
        bringToFront();
        return { killed };
    }

    // For an ALREADY RUNNING launcher no new instance is started, we only switch to its window. There is no `spawn`, so no
    // `child.on('close')` — the external-PID watcher brings the launcher back. Steam exception: the switch also turns on Big Picture.
    async function switchToRunning(launcher, pid) {
        const appId = launcher.id;
        const isSteam = isSteamLauncher(launcher);
        log(`Already running: ${appId} (pid ${pid || '?'}) — switching${isSteam ? ' + Big Picture' : ''}`);
        closeOpenSession();
        adopted = null;
        setHandsOver(false); // the watched process IS the client: its end is the real end
        onLaunchSequenceStart();
        scheduleLauncherHide();

        let raised = false;
        try {
            if (isSteam) {
                await raiseSteamBigPicture();
                raised = true;
            } else {
                raised = await activateWindow(launcher.wmMatch || launcher.name);
            }
        } catch (err) {
            log(`Switch error (${appId}): ${err.message}`);
        }

        if (!raised && !isSteam) {
            log(`No window to activate (${appId}) — falling back to a normal launch`);
            spawnGame({ appId, cmd: launcher.cmd, args: launcher.args });
            return;
        }

        recordUsage(appId);
        session.begin(appId, launcher.cmd, launcher.args, { name: launcher.name, wmMatch: launcher.wmMatch }, undefined, { pid });
        externalWatch.watch(pid, appId);
    }

    // A game a crashed run launched still runs (lib/launch/session-handoff.js `findLive`, at startup, before the window exists): this run
    // takes its session over instead of covering it — the launch sequence on (the foreground guard pauses, do-not-disturb), the playtime
    // counted from the original start, its PID watched (its end → the usual return, with the short delay: it had the screen), and the
    // window hidden until then. PS + Select reaches it by its PID (`forceCloseTarget`).
    /** @param {import('./session-handoff.js').HandoffRecord & { elapsedMs: number }} rec */
    function adoptRunning(rec) {
        const { appId, pid, cmd, args, meta, name, elapsedMs, startedNs } = rec;
        log(`Taking over a running session: ${appId} (pid ${pid}, ${Math.round(elapsedMs / 1000)} s in)`);
        setHandsOver(false);
        onLaunchSequenceStart();
        hideLauncherNow(); // the game had the screen: its exit is the real end; no window to hide yet
        session.begin(appId, cmd, args, meta, name || undefined, { pid, elapsedMs, startedNs });
        adopted = { pid, starttime: rec.starttime, launch: { cmd, args } };
        externalWatch.watch(pid, appId);
    }

    return {
        spawnGame, switchToRunning, adoptRunning, bringToFront, hideLauncherNow, cancelLauncherHide, cancelLaunch, forceCloseSession,
        getActiveSession: session.publicSession, resumeActiveSession,
    };
}

module.exports = { createLaunchController, DEFAULT_TIMINGS, childEnv };
