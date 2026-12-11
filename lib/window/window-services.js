// @ts-check
'use strict';

// main.js section 4 in one call: the kiosk window (lib/window/main-window.js) and the services around it — the foreground guard, the
// output mover, the startup reveal, the renderer crash guard / start check / hang watchdog — plus its load-time steps (the move to the
// startup monitor, the GPU check) and the bring-to-front of a second instance. main.js keeps the window reference (`createWindow()`
// returns it) and the "a game holds the screen" state (`isScreenBusy` / `isGameRunning`). Electron is passed in, never required.
// Background: docs/dev/architecture.md#mainjs-the-composition-root

const path = require('path');
const { STARTUP_WINDOW_MOVE_RETRY_MS, GPU_CHECK_DELAY_MS } = require('../timings.js');
const { requireDeps } = require('../ipc/require-deps.js');
const safeModeLib = require('../startup/safe-mode.js');
const gpuFallback = require('../startup/gpu-fallback.js');
const { createWindowReveal } = require('../startup/window-reveal.js');
const { createRendererStartCheck } = require('../startup/renderer-start-check.js');
const windowActivate = require('./window-activate.js');
const { createLauncherMover } = require('./window-to-output.js');
const { createForegroundGuard } = require('./foreground-guard.js');
const { createMainWindow, logChildProcessGone, entryPagePath, entryPageUrl } = require('./main-window.js');
const { createRendererWatchdog } = require('./renderer-watchdog.js');

/**
 * @param {Object} deps
 * @param {any} deps.app Electron's `app` (`exit`, `getGPUFeatureStatus`, the `child-process-gone` event)
 * @param {any} deps.BrowserWindow
 * @param {any} deps.screen Electron's `screen` (the GNOME / X11 window move)
 * @param {string} deps.repoRoot
 * @param {((msg: string) => void) & { warn: (msg: string) => void, error: (msg: string) => void }} deps.log
 * @param {any} deps.config the config store (the start check's rollback marker)
 * @param {any} deps.prefs lib/prefs.js (`getAlwaysOnTop`)
 * @param {any} deps.displays lib/output/displays.js
 * @param {string} deps.ozonePlatform `wayland` / `x11`
 * @param {{ safe: boolean }} deps.safeMode
 * @param {any} deps.gpu the GPU decision of lib/startup/early-switches.js
 * @param {any} deps.startupTimeline
 * @param {() => any} deps.getWindow the window main.js holds (null before `createWindow()`)
 * @param {(channel: string, payload?: unknown) => void} deps.sendToRenderer
 * @param {() => boolean} deps.isScreenBusy a game is starting / running, or the polkit password dialog is up (the guard pauses)
 * @param {() => boolean} deps.isGameRunning a game is starting / running (the hang watchdog does not arm; a second instance reveals a
 *   window still hidden over a taken-over session)
 * @param {(idle: boolean) => void} deps.onIdleChange the screensaver came / went (the heartbeat's `idle`)
 * @param {() => void} deps.onFirstLoad the page's FIRST load, not in safe mode (main's startup warmup)
 * @param {() => void} deps.forceQuitCleanup
 * @param {(reason: string, logFn?: (msg: string) => void) => void} deps.relaunch
 */
function createWindowServices(deps) {
    requireDeps(deps, ['app', 'BrowserWindow', 'screen', 'repoRoot', 'log', 'config', 'prefs', 'displays', 'ozonePlatform', 'safeMode',
        'gpu', 'startupTimeline', 'getWindow', 'sendToRenderer', 'isScreenBusy', 'isGameRunning', 'onIdleChange', 'onFirstLoad',
        'forceQuitCleanup', 'relaunch'], 'createWindowServices');
    const { app, BrowserWindow, screen, repoRoot, log, config, prefs, displays, ozonePlatform, safeMode, gpu, startupTimeline, getWindow,
        sendToRenderer, isScreenBusy, isGameRunning, onIdleChange, onFirstLoad, forceQuitCleanup, relaunch } = deps;

    // Foreground guard: on a kiosk machine the launcher is the shell — unless a game is running/starting (or the polkit dialog of a
    // package install is up), the screen is always its own.
    const foregroundGuard = createForegroundGuard({
        getWindow, getAlwaysOnTop: () => prefs.getAlwaysOnTop(), isLaunchSequenceActive: isScreenBusy, windowActivate, log,
    });
    // Moves the launcher window to an output (KWin script / GNOME+X11: Electron).
    const launcherMover = createLauncherMover({ screen, getWindow, displays, platform: ozonePlatform, log });
    // The startup reveal: the hidden window is shown once the startup outputs settled (main.js section 6).
    const windowReveal = createWindowReveal({ getWindow, sendToRenderer, mark: (s) => startupTimeline.mark(s), log });

    // Beyond a crash: did the UI come up (no `launchersRendered` → self-update rollback / one reload; the healthy point —
    // lib/startup/renderer-start-check.js), and does its input loop beat (a hang → crash → the reload below — ./renderer-watchdog.js).
    const rendererStartCheck = createRendererStartCheck({ log, config, repoRoot, startupTimeline, afterReveal: windowReveal.afterReveal, relaunch });
    const rendererCrashGuard = safeModeLib.createRendererCrashGuard();
    const onCrashesInSafeMode = safeModeLib.createRepeatedCrashHandler({
        safe: safeMode.safe, log, exit: () => { forceQuitCleanup(); app.exit(1); }, relaunch: (reason) => relaunch(reason, log.error) });
    // The crash guard gave up: a self-update's rollback first (the update's renderer keeps dying) — safe mode / exit only without one.
    const onRepeatedRendererCrash = () => {
        rendererStartCheck.rollbackNow().then((rolledBack) => { if (!rolledBack) onCrashesInSafeMode(); }, () => onCrashesInSafeMode());
    };
    const rendererWatchdog = createRendererWatchdog({ log, getWindow, isBusy: isGameRunning, onIdleChange });

    app.on('child-process-gone', (event, details) => logChildProcessGone(details, log));

    function createWindow() {
        const win = createMainWindow({
            BrowserWindow, preloadPath: path.join(repoRoot, 'preload.js'), iconPath: path.join(repoRoot, 'assets', 'logo', 'logo-512.png'),
            indexPath: entryPagePath(repoRoot), indexUrl: entryPageUrl(repoRoot), log,
            crash: { guard: rendererCrashGuard, limit: safeModeLib.RENDERER_CRASH_LIMIT, log, onGiveUp: onRepeatedRendererCrash },
            watchers: [rendererStartCheck.watch, rendererWatchdog.watch],
        });
        // `once`: a renderer reload (fatal overlay ✕) must not restart the warmup.
        win.webContents.once('did-finish-load', () => {
            startupTimeline.mark('rendererLoaded');
            if (!safeMode.safe) {
                onFirstLoad();
                // KWin does not necessarily open a new window on the "priority 1" output — move it to the
                // startup monitor, once it is shown (KWin cannot see a hidden one). TWICE: while the window is still
                // entering fullscreen, KWin may override the early move ("did not start fullscreen the first time");
                // the 2nd call runs on the finished window and is a no-op if it is already in place.
                windowReveal.afterReveal(() => {
                    launcherMover.moveToStartupMonitor();
                    setTimeout(() => launcherMover.moveToStartupMonitor(), STARTUP_WINDOW_MOVE_RETRY_MS).unref();
                });
            }
            setTimeout(() => gpuFallback.checkAfterLoad({
                decision: gpu, status: app.getGPUFeatureStatus().gpu_compositing, log,
            }), GPU_CHECK_DELAY_MS).unref();
        });
        // Debounced: a passing blur (notification, KWin OSD) must not fight the window; a game launch sets
        // the launch sequence active synchronously before this runs.
        win.on('blur', () => foregroundGuard.schedule());
        return win;
    }

    // A second instance was started (bootstrap.js's single-instance lock): bring this one to the front. Still hidden: while it waits for
    // the startup outputs, it stays so (they reveal it); hidden over a game a crashed run left running (its session taken over — the reveal
    // would come at the game's end), the user asked for the launcher: it is revealed now.
    function bringToFront() {
        const win = getWindow();
        if (!win || win.isDestroyed()) return;
        if (!windowReveal.isRevealed()) {
            if (isGameRunning()) windowReveal.revealAfterOutputs(null).then(bringToFront).catch(() => {});
            return;
        }
        if (win.isMinimized()) win.restore();
        win.show();
        foregroundGuard.raise('brought forward from outside'); // behind a game the window is mapped: `show()` alone does not raise it
        sendToRenderer('launcher-revealed'); // the loader must not get stuck next to a running game
    }

    return { foregroundGuard, launcherMover, windowReveal, rendererWatchdog, createWindow, bringToFront };
}

module.exports = { createWindowServices };
