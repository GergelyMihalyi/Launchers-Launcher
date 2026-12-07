// @ts-check
'use strict';

// The state machine of launching a launcher/game: spawn + spawn watchdog, bringing the launcher back (`bringToFront`) on every exit
// path, and the ways to stop a launch (cancel, PS + Select). Its parts: the window hiding/covering (launch-window.js), the
// session record (launch-session.js), watching a process we did not spawn (external-process-watch.js). Gotchas: the `steam` wrapper's
// `exit 0`, a stale child's events. Does not know Electron/IPC: the caller passes `sendToRenderer`, a `getWindow()` getter and callbacks;
// `spawn`, the window and the timers are injectable (`test/launch/launch-controller.test.js`).
// Background: docs/dev/launching.md#the-launch-state-machine

const { spawn: realSpawn } = require('child_process');
const { sessionEnv } = require('../exec.js');
const { isSteamLauncher } = require('../launchers/steam-library.js');
const launchErrors = require('./launch-errors.js');
const { flatpakRunAppId } = require('../flatpak.js');
const { LAUNCH_TIMINGS } = require('../timings.js');
const { createLaunchWindowControl } = require('./launch-window.js');
const { createLaunchSession } = require('./launch-session.js');
const { createExternalProcessWatch } = require('./external-process-watch.js');

// The state machine's timers (spawn watchdog, blur guard, hide fallback, bring back, quick exit, external-PID watch) — values +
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
        recordUsage,            // (appId, name?) => void  (name: the game's shown name, `extra.name` of spawnGame)
        recordUsageDuration = () => null, // (appId, ms) => total ms | null  (in bringToFront(), the session length)
        todayPlaytimeMs = () => null,     // () => today's total playtime in ms (the measure of the playtime reminder)
        recordRecentGame,       // (meta) => boolean  (did it write — if true the caller pushes)
        invalidateRecent,       // (appId|null) => void (clears the derived "recently played" cache — the closed session's appId, so only the affected source is invalidated)
        launchersPayload,       // () => a running-changed / app payload
        onLauncherShown,        // () => void (e.g. start the "● RUNNING" poller)
        onLauncherHidden,       // () => void (e.g. stop the poller)
        onLaunchSequenceStart = () => {}, // () => void (a launch started — the main window hands over the screen)
        onLaunchSequenceEnd = () => {},   // () => void (the launcher is back — the foreground guard is armed again)
        activateWindow,         // (query) => Promise<boolean> (KWin WindowsRunner)
        raiseSteamBigPicture,   // () => Promise<void>
        killFlatpakApp = async () => false, // (flatpakId) => Promise<boolean> — for `cancelLaunch()`
        forceClose = null,      // { terminate, forceKill } of lib/launch/force-close.js — for `forceCloseSession()` (PS + Select)
        isFlatpakInstalled = async () => null, // (appId) => Promise<boolean|null> — to find the reason of a quick exit
        debugChild = false,     // log the child's stdout/stderr
        spawn = realSpawn,      // injectable for tests
        timings,                // overrides of DEFAULT_TIMINGS (tests: short values)
        // MONOTONIC clock for every elapsed-time measurement: the wall clock (`Date.now()`) would count suspend time as playtime,
        // and a clock adjustment (NTP) could cause a false timeout.
        now = () => performance.now(),
    } = deps;
    const T = { ...DEFAULT_TIMINGS, ...(timings || {}) };

    // The parts (see the header) get the same merged timers and clock.
    const { hideLauncherNow, scheduleLauncherHide, cancelLauncherHide, coverDesktopWithLauncher } = createLaunchWindowControl({
        getWindow, onLauncherHidden, timings: T, now,
    });
    const session = createLaunchSession({ now, recordUsageDuration, todayPlaytimeMs, sendToRenderer, activateWindow, log });
    // A watched external process ended → the same return as `child.on('close')` (no PID: the fallback delay).
    const externalWatch = createExternalProcessWatch({ onEnded: scheduleBringToFront, timings: T, now, log });

    // ✕ on the home screen's "BACK" item: activates the running game's window, then hides the launcher so the game is visible (even when
    // no window could be activated — GNOME). `{ ok, activated }`; no session → ok: false.
    async function resumeActiveSession() {
        const res = await session.activate();
        if (res.ok) hideLauncherNow();
        return res;
    }

    // --- Bringing the launcher back ---
    // A stored, overridable timer: the `child` 'close' AND 'error' branches (or a wrapper quickly `exit 0`-ing + the real exit) must not
    // schedule two separate `bringToFront`s.
    let bringToFrontTimer = null;

    function scheduleBringToFront(delay = T.bringToFrontMs) {
        // The launch is over (the game exited / failed): the renderer switches the loading screen from "<name> STARTING... / hold ○ =
        // cancel" to a neutral "returning" state for the delay below — a cancel would be meaningless (and misleading) by now.
        sendToRenderer('launcher-returning');
        coverDesktopWithLauncher();
        if (bringToFrontTimer) clearTimeout(bringToFrontTimer);
        bringToFrontTimer = setTimeout(() => {
            bringToFrontTimer = null;
            bringToFront();
        }, delay);
    }

    function bringToFront() {
        const win = getWindow();
        if (!win || win.isDestroyed()) return;
        if (bringToFrontTimer) { clearTimeout(bringToFrontTimer); bringToFrontTimer = null; }
        cancelLauncherHide();
        externalWatch.clear();
        // The session's length into `usage[appId].totalMs` + the running game closed. `closedAppId` tells `invalidateRecent()` WHICH launcher
        // closed (null on a spawn error/watchdog timeout, since no session ever started — correctly: then there is nothing to invalidate,
        // the derived playtime files cannot have changed).
        const { closedAppId, summary } = session.end();
        onLaunchSequenceEnd(); // the launch sequence is over — the foreground guard is armed again
        win.show();
        win.setFullScreen(true);
        win.focus();
        sendToRenderer('app-closed', summary || undefined);
        // Fresh payload: the recently played strips (steam/retroarch derived) should refresh after a game even if the "● RUNNING" set did not change
        // meanwhile. By passing `closedAppId` the caller (usage.invalidateDerivedRecent) ONLY clears the actually affected source, not all 6.
        invalidateRecent(closedAppId);
        sendToRenderer('running-changed', launchersPayload());
        onLauncherShown();
    }

    // --- Controller force close of ANY launched app (PS + Select held — lib/evdev-pads.js `onHoldCombo`) ---
    // The launcher window is hidden meanwhile, and a hidden Electron window's renderer loop stops — so the hold is detected in MAIN (evdev),
    // not in the renderer. The ONLY controller exit for an app without its own (melonDS) — no per-emulator exception.
    // Target = OUR spawned, still running process (`runningChild`): flatpak → the processes in its sandbox, native → the process tree.
    // SIGTERM first (the app may save), the hard stop after `forceCloseGraceMs` — see lib/launch/force-close.js. The return to the
    // launcher is the usual `child.on('close')` → `scheduleBringToFront()` path. NOT for Steam (the `steam` wrapper exits right away,
    // and closing the Steam client itself is not wanted — user decision 2026-12-02), nor for a launcher we only switched to
    // (`switchToRunning`, no child of ours). `{ ok, reason? }`.
    let forceCloseTimer = null;

    async function forceCloseSession() {
        const child = runningChild;
        const launch = activeLaunch;
        if (!child || !launch || child.exitCode != null || child.signalCode != null) {
            log('Force close (PS + Select): no running app launched by the launcher');
            return { ok: false, reason: 'none' };
        }
        if (isSteamLauncher({ cmd: launch.cmd, args: launch.args })) {
            log('Force close (PS + Select): skipped — Steam is not force closed');
            return { ok: false, reason: 'steam' };
        }
        if (forceCloseTimer || !forceClose) return { ok: false, reason: forceCloseTimer ? 'pending' : 'unavailable' };
        const flatpakId = launch.cmd === 'flatpak' ? flatpakRunAppId(launch.args) : null;
        killRequested = true; // the SIGTERM/137 exit must not count as a "failed launch"
        log(`Force close (PS + Select): ${flatpakId || launch.cmd} (pid ${child.pid}), hard stop after ${T.forceCloseGraceMs} ms`);
        let targets = [];
        try {
            ({ targets } = await forceClose.terminate({ pid: child.pid, flatpakId }));
        } catch (err) {
            log(`Force close error: ${err.message}`);
        }
        forceCloseTimer = setTimeout(() => {
            forceCloseTimer = null;
            const childAlive = child.exitCode == null && child.signalCode == null;
            forceClose.forceKill({ pid: child.pid, flatpakId, targets, childAlive })
                .catch((err) => log(`Force close error: ${err.message}`));
        }, T.forceCloseGraceMs);
        return { ok: true };
    }

    // --- Spawn lifecycle ---
    // `runningChild` is only tracked (for the spawn watchdog's identity check) — it is NOT killed when the launcher quits (lost game
    // progress is worse than an orphan process).
    let runningChild = null;
    let spawnWatchdog = null;
    let killRequested = false;
    let activeLaunch = null; // { cmd, args } — the latest spawnGame (for cancelLaunch's flatpak ID)

    function clearSpawnWatchdog() {
        if (spawnWatchdog) { clearTimeout(spawnWatchdog); spawnWatchdog = null; }
    }

    // Every `launch-*` handler (lib/ipc/launch-ipc.js) calls this — for all of them the spawned process is the running app/emulator/client
    // itself, `close` = an actual exit (the Steam wrapper's early `exit 0` is the known exception).
    // `extra`: `{ env?, name? }` — `env` on top of the child's env, `name` the game's shown name booked into `usage` (Settings → Playtime).
    function spawnGame(appId, cmd, args, meta, extra) {
        log(`Spawning: ${cmd} ${args.join(' ')}`);
        activeLaunch = { cmd, args };

        // The launcher does NOT leave fullscreen — it keeps covering the desktop/taskbar while loading; the launched app's window comes on top
        // because of KWin stacking, then on `blur` (or the fallback timer) we hide fully.
        onLaunchSequenceStart(); // from now on a main-window blur means "game is starting", not "something pushed in"
        scheduleLauncherHide();

        const child = spawn(cmd, args, {
            stdio: ['ignore', debugChild ? 'pipe' : 'ignore', debugChild ? 'pipe' : 'ignore'],
            env: extra && extra.env ? { ...childEnv(), ...extra.env } : childEnv(),
        });

        runningChild = child;
        killRequested = false;
        const spawnedAt = now();
        clearSpawnWatchdog();
        spawnWatchdog = setTimeout(() => {
            spawnWatchdog = null;
            if (runningChild !== child) return; // closed meanwhile / new launch
            log(`Spawn watchdog: ${cmd} did not start within ${T.spawnWatchdogMs} ms`);
            cancelLauncherHide();
            scheduleBringToFront(0);
            sendToRenderer('app-error', { appId, ...launchErrors.spawnTimeoutInfo(cmd, args) });
        }, T.spawnWatchdogMs);

        if (debugChild && child.stdout && child.stderr) {
            child.stdout.on('data', (d) => log(`[stdout] ${String(d).trimEnd()}`));
            child.stderr.on('data', (d) => log(`[stderr] ${String(d).trimEnd()}`));
        }

        child.on('spawn', () => {
            clearSpawnWatchdog();
            log(`Spawned OK, PID: ${child.pid}`);
            recordUsage(appId, extra && extra.name);
            session.begin(appId, cmd, args, meta);
            if (meta && recordRecentGame(meta)) {
                sendToRenderer('running-changed', launchersPayload()); // refresh the recently played strips
            }
        });

        child.on('error', (err) => {
            clearSpawnWatchdog();
            // If a NEW spawnGame() overwrote `runningChild` meanwhile (e.g. a slowly closing earlier wrapper process still sends 'error' after it),
            // this is NO LONGER the current session — bringToFront/cancelLauncherHide would wrongly close the OTHER, actually running game.
            if (runningChild !== child) { log(`Spawn error (elavult session): ${err.message}`); return; }
            runningChild = null;
            log(`Spawn error: ${err.message}`);
            cancelLauncherHide();
            scheduleBringToFront();
            sendToRenderer('app-error', { appId, ...launchErrors.spawnErrorInfo(err, cmd) });
        });

        child.on('close', (code, signal) => {
            clearSpawnWatchdog();
            // Same guard as in the 'error' branch — the close of a stale (overwritten) session must not bring back/close the launcher from under
            // ANOTHER, still running game.
            if (runningChild !== child) { log(`Closed (elavult session), code: ${code}, signal: ${signal}`); return; }
            runningChild = null;
            log(`Closed, code: ${code}, signal: ${signal}`);
            cancelLauncherHide();
            scheduleBringToFront();
            const elapsedMs = now() - spawnedAt;
            if (launchErrors.isQuickFailure({ code, signal, elapsedMs, quickExitMs: T.quickExitMs, killRequested })) {
                reportQuickExit(appId, cmd, args, code, elapsedMs);
            }
        });

        return child;
    }

    // Cancel a launch on the loading screen (the renderer's hold ○): if OUR spawned child is still alive, stop it (flatpak: `flatpak kill`
    // — killing the `flatpak run` wrapper does not necessarily stop the app inside the sandbox; otherwise SIGTERM), and the launcher comes
    // back immediately. If the process has already detached (the `steam` wrapper `exit 0`-ed, we switched to a running launcher), only the
    // launcher comes back — we cannot stop a game that is already starting; the caller reports that (`killed: false`) to the user. Because
    // `runningChild` is reset, the child's later 'close' does not schedule another bring-back as a "stale session". `{ killed }`.
    async function cancelLaunch() {
        const child = runningChild;
        const launch = activeLaunch;
        let killed = false;
        clearSpawnWatchdog();
        if (child && child.exitCode == null && child.signalCode == null) {
            killRequested = true; // the 137/SIGTERM exit must not count as a "failed launch"
            runningChild = null;
            try {
                const flatpakId = launch && launch.cmd === 'flatpak' ? flatpakRunAppId(launch.args) : null;
                killed = flatpakId ? await killFlatpakApp(flatpakId) : child.kill('SIGTERM');
            } catch (err) {
                log(`Cancel launch error: ${err.message}`);
            }
        }
        log(`Launch cancelled (${killed ? 'the process was stopped' : 'no process to stop'})`);
        cancelLauncherHide();
        bringToFront();
        return { killed: !!killed };
    }

    // Quick exit with an error code → find the likely reason (is the flatpak installed) + `app-error`.
    // Async (flatpak info), best effort — bringing the launcher back does not depend on it.
    async function reportQuickExit(appId, cmd, args, code, elapsedMs) {
        let flatpakInstalled = null;
        const appIdFlatpak = cmd === 'flatpak' ? flatpakRunAppId(args) : null;
        if (appIdFlatpak) {
            try { flatpakInstalled = await isFlatpakInstalled(appIdFlatpak); } catch (err) { flatpakInstalled = null; }
        }
        const info = launchErrors.quickExitInfo({ cmd, args, code, flatpakInstalled });
        log(`Launch failed (${appId}): ${info.error} — after ${elapsedMs} ms`);
        sendToRenderer('app-error', { appId, ...info });
    }

    // For an ALREADY RUNNING launcher no new instance is started, we only switch to its window. There is no `spawn`, so no
    // `child.on('close')` — the external-PID watcher brings the launcher back. Steam exception: the switch also turns on Big Picture.
    async function switchToRunning(launcher, pid) {
        const appId = launcher.id;
        const isSteam = isSteamLauncher(launcher);
        log(`Already running: ${appId} (pid ${pid || '?'}) — switching${isSteam ? ' + Big Picture' : ''}`);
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
            spawnGame(appId, launcher.cmd, launcher.args);
            return;
        }

        recordUsage(appId);
        session.begin(appId, launcher.cmd, launcher.args, { name: launcher.name, wmMatch: launcher.wmMatch });
        externalWatch.watch(pid, appId);
    }

    return {
        spawnGame, switchToRunning, bringToFront, hideLauncherNow, cancelLauncherHide, cancelLaunch, forceCloseSession,
        getActiveSession: session.publicSession, resumeActiveSession,
    };
}

module.exports = { createLaunchController, DEFAULT_TIMINGS, childEnv };
