// @ts-check
'use strict';

// Builds the launch state machine (./launch-controller.js) for main.js section 5 with its host adapters and session side effects — the
// flatpak kill / install check, the PS + Select force close, window activation, the Steam Big Picture raise, do-not-disturb while
// playing, the usage + "recently played" bookkeeping (lib/recent/session-refresh.js), each native program's own systemd scope, taking
// over a game a crashed run left running, and closing the launcher a game was played through after it (./launcher-after-game.js).
// main.js hands over only its own state, as the `hooks` (what happens when a launch starts / ends, when the launcher is shown / hidden).
// Background: docs/dev/launching.md

const path = require('path');
const { spawn } = require('child_process');
const { execFileAsync, EXEC_TIMEOUT_MS } = require('../exec.js');
const { LAUNCH_SCOPE_PROBE_TIMEOUT_MS } = require('../timings.js');
const { dataHome, runtimeDir } = require('../xdg.js');
const { desktopEnv } = require('../desktop-env.js');
const { requireDeps } = require('../ipc/require-deps.js');
const flatpak = require('../flatpak/flatpak-cli.js');
const lutrisLibrary = require('../launchers/lutris-library.js');
const { createSessionRefresh } = require('../recent/session-refresh.js');
const { steamExecSpec, findSteamLauncher } = require('./launch-specs.js');
const { createLaunchController, childEnv } = require('./launch-controller.js');
const { createLaunchScope } = require('./launch-scope.js');
const { createSessionHandoff } = require('./session-handoff.js');
const { createForceClose } = require('./force-close.js');
const { createDoNotDisturb } = require('./do-not-disturb.js');
const { createLauncherClose } = require('./launcher-close.js');
const { createLauncherAfterGame } = require('./launcher-after-game.js');
const windowActivate = require('../window/window-activate.js');

/** @typedef {ReturnType<typeof import('../games/game-data-services.js').createGameDataServices>} GameData */

/**
 * @param {Object} deps
 * @param {() => any} deps.getWindow
 * @param {((msg: string) => void) & { warn: (msg: string) => void, error: (msg: string) => void }} deps.log
 * @param {(channel: string, payload?: unknown) => void} deps.sendToRenderer
 * @param {{ getDoNotDisturb: () => boolean, getLauncherStayOpen: () => Record<string, boolean> }} deps.prefs lib/prefs.js
 * @param {GameData['usage']} deps.usage the usage / playtime bookkeeping (lib/recent/usage.js)
 * @param {GameData['recentCovers']} deps.recentCovers
 * @param {GameData['emulatorSources']} deps.emulatorSources
 * @param {{ recheckTarget: (cmd: string, args: string[]) => void }} deps.launcherInstall
 * @param {() => any} deps.launchersPayload the `running-changed` payload
 * @param {() => any[]} deps.getLaunchers the active launchers (the Steam launcher's variant for Big Picture, the one closed after its game)
 * @param {(launcher: any) => Promise<{ running: boolean, pid: number|null }>} deps.isLauncherRunning lib/launch/running.js
 * @param {{ schedule: (opts?: any) => void, raise: (why: string) => void }} deps.foregroundGuard
 * @param {(appId: string) => void} deps.scheduleReturnWarmup the Games panel warmup after a session
 * @param {{ revealAfterOutputs: (applyOutputs: null) => Promise<void> }} deps.windowReveal the startup reveal — deferred to the end of a
 *   taken-over session (lib/startup/window-reveal.js; a no-op once the window was shown)
 * @param {{ onLauncherShown: () => void, onLauncherHidden: () => void, onLaunchSequenceStart: () => void,
 *   onLaunchSequenceEnd: () => void }} deps.hooks
 */
function createLaunchServices(deps) {
    requireDeps(deps, ['getWindow', 'log', 'sendToRenderer', 'prefs', 'usage', 'recentCovers', 'emulatorSources',
        'launcherInstall', 'launchersPayload', 'getLaunchers', 'foregroundGuard', 'scheduleReturnWarmup', 'windowReveal', 'hooks',
        'isLauncherRunning'], 'createLaunchServices');
    const { getWindow, log, sendToRenderer, prefs, usage, recentCovers, emulatorSources, launcherInstall,
        launchersPayload, getLaunchers, foregroundGuard, scheduleReturnWarmup, windowReveal, hooks, isLauncherRunning } = deps;

    // Do-not-disturb while playing — wired to the launch sequence (the `doNotDisturb` pref).
    // `recover()` restores GNOME notifications left disabled by an earlier crashed run.
    const doNotDisturb = createDoNotDisturb({
        log, execFileAsync, spawn, execTimeoutMs: EXEC_TIMEOUT_MS,
        desktop: desktopEnv(),
        markerFile: path.join(dataHome(), 'launchers-launcher', 'gnome-dnd-active'),
    });
    doNotDisturb.recover();

    // Each native program in its own systemd scope, out of the watcher unit's cgroup (lib/launch/launch-scope.js) — probed once now.
    const launchScope = createLaunchScope({ execFileAsync, env: childEnv, log, timeoutMs: LAUNCH_SCOPE_PROBE_TIMEOUT_MS });
    launchScope.probe();

    // The running session handed over to the next run of the launcher (lib/launch/session-handoff.js).
    const handoff = createSessionHandoff({ dir: path.join(runtimeDir(), 'launchers-launcher'), log });

    // "Recently played" bookkeeping around a session + targeted cache invalidation / warmup.
    const sessionRefresh = createSessionRefresh({ usage, recentCovers, emulatorSources, lutrisLibrary, scheduleReturnWarmup });

    // The launcher a game was played through (RecompLauncher) closed after the game, unless kept open — a new launch cancels it.
    const afterGame = createLauncherAfterGame({
        findLauncher: (id) => getLaunchers().find((l) => l.id === id),
        isLauncherRunning,
        closeLauncher: createLauncherClose({ isLauncherRunning, log }).closeLauncher,
        stayOpen: (id) => prefs.getLauncherStayOpen()[id] === true,
        keepReason: (id, gameId) => {
            const src = emulatorSources[id];
            return src && src.afterGame ? src.afterGame.keepReason(gameId) : '';
        },
        log,
    });

    // The launch window state machine (spawn + watchdog, blur-hide, `bringToFront`, external-PID watch).
    const controller = createLaunchController({
        getWindow,
        log,
        sendToRenderer,
        killFlatpakApp: (appId) => flatpak.killFlatpakApp(appId),
        forceClose: createForceClose({ log, listFlatpakSandboxes: flatpak.listFlatpakSandboxes, killFlatpakApp: flatpak.killFlatpakApp }),
        isFlatpakInstalled: (appId) => flatpak.flatpakAppInstalled(appId), onTargetFailed: (cmd, args) => launcherInstall.recheckTarget(cmd, args),
        recordUsage: (appId, name, romPath) => usage.recordUsage(appId, name, romPath),
        recordUsageDuration: (appId, ms) => usage.recordUsageDuration(appId, ms), todayPlaytimeMs: () => usage.todayPlaytimeMs(),
        recordRecentGame: (meta) => sessionRefresh.recordRecentGame(meta),
        invalidateRecent: (appId) => sessionRefresh.afterSession(appId),
        launchersPayload,
        onLauncherShown: hooks.onLauncherShown,
        ensureFront: () => foregroundGuard.schedule({ force: true }), takeFocus: (why) => foregroundGuard.raise(why),
        onLauncherHidden: hooks.onLauncherHidden,
        onLaunchSequenceStart: () => { afterGame.cancel(); hooks.onLaunchSequenceStart(); if (prefs.getDoNotDisturb()) doNotDisturb.start(); },
        onSessionReturned: (appId) => afterGame.gameEnded(appId),
        // a taken-over session's window was never shown: its end is this run's startup reveal (no-op otherwise)
        onLaunchSequenceEnd: () => { doNotDisturb.stop(); windowReveal.revealAfterOutputs(null); hooks.onLaunchSequenceEnd(); },
        activateWindow: (query, opts) => windowActivate.activateWindow(query, opts), canActivateWindows: () => windowActivate.canActivateWindows(),
        raiseSteamBigPicture: () => {
            // Native OR flatpak Steam — according to the added steam launcher (lib/ipc/launch-ipc.js).
            const spec = steamExecSpec(findSteamLauncher(getLaunchers()), ['steam://open/bigpicture']);
            return execFileAsync(spec.cmd, spec.args, { timeout: EXEC_TIMEOUT_MS });
        },
        scopeLaunch: (launch) => launchScope.wrap(launch), handoff,
        // The launched app's stdout/stderr only reaches the log with this (otherwise a running game would bloat it).
        debugChild: process.env.LAUNCHER_DEBUG_CHILD === '1',
    });
    // At startup, before the window (main.js): a game a crashed run left running → its session is taken over, the window stays hidden
    // until it ends (no TV power-on, no output switch, no reveal on top of it). → whether one was.
    function takeOverRunningSession() {
        const running = handoff.findLive();
        if (running) controller.adoptRunning(running);
        return !!running;
    }
    // A USER quit (PS + ○, the TV-mode exit, the quick-power "Quit") with a session still open: its record must not make the next run
    // take a tray client / a leftover process over and stay hidden. Not at `will-quit` in general: a SIGTERM (a watcher restart) is a takeover.
    const forgetSession = () => handoff.clear();
    return { ...controller, doNotDisturb, takeOverRunningSession, forgetSession };
}

module.exports = { createLaunchServices };
