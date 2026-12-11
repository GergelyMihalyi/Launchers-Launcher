// @ts-check
'use strict';

// The launcher window around a launch: once the launched app has taken the focus (on `blur`, with the early-blur guard and a fallback
// timer) it steps BEHIND the app — still mapped, so the desktop never shows when the app's window goes —, and a window that did have to
// be hidden covers the desktop again, without the focus, the moment the app exits. Taking the focus back (`bringToFront`) is the
// state machine's return part (lib/launch/launch-return.js): it also closes the session.
// Background: docs/dev/launching.md#the-launch-state-machine

/**
 * @param {Object} deps
 * @param {() => any} deps.getWindow        BrowserWindow | null (the window may be recreated)
 * @param {() => void} deps.onLauncherHidden the launcher is out of the app's way (behind it or hidden) — e.g. stop the "● RUNNING" poller
 * @param {() => void} [deps.onSteppedBehind] the app has the screen, the launcher waits behind it (the loading screen turns "returning")
 * @param {{ hideMinMs: number, hideFallbackMs: number }} deps.timings
 * @param {() => number} deps.now           monotonic clock
 */
function createLaunchWindowControl(deps) {
    const { getWindow, onLauncherHidden, onSteppedBehind = () => {}, timings: T, now } = deps;
    let hideFallbackTimer = null;
    let earlyBlurTimer = null;
    let blurHideHandler = null;
    let launchStartedAt = 0;
    // Did the app take the screen during this launch (the launcher stepped behind it, or hid for "back to the game")? Then its exit is the
    // real end of the session (the short return delay); an exit before that is a wrapper / a failed start. NOT the fallback hide: no
    // `blur` came, nothing visibly took the screen — the exit after it may still be a wrapper's.
    let yielded = false;

    // Unmapped: only where the launcher may still be IN FRONT of the app — the fallback timer (no `blur` at all: we still have the focus)
    // and the "back to the game" tile with no activatable window (GNOME). The desktop shows when the app exits, until
    // `coverDesktopWithLauncher()`.
    function hideLauncherNow() {
        yielded = true;
        hideWindow();
    }

    function hideWindow() {
        cancelLauncherHide();
        onLauncherHidden();
        const win = getWindow();
        if (win && !win.isDestroyed()) win.hide();
    }

    // The app has the focus, so it is in front: the launcher stays mapped and fullscreen BEHIND it, and when the app's window goes, the
    // compositor shows the launcher's last frame at once. Unmapping (`hide()`) left the desktop visible from the app's window closing until
    // its process exited and the re-shown window painted. A visible window's renderer still reads the pad: renderer/gamepad.js parks its
    // input while a game holds the screen (renderer/state.js `gameHoldsScreen`).
    function stepBehindApp() {
        cancelLauncherHide();
        yielded = true;
        onLauncherHidden();
        onSteppedBehind();
    }

    function scheduleLauncherHide() {
        cancelLauncherHide();
        yielded = false;
        const win = getWindow();
        if (!win) return;
        launchStartedAt = now();
        blurHideHandler = () => {
            const elapsed = now() - launchStartedAt;
            if (elapsed >= T.hideMinMs) {
                stepBehindApp();
                return;
            }
            // Early blur: wait until the minimum, and only step back if we have still lost the focus by then (so the app really took it,
            // not a passing OSD).
            if (!earlyBlurTimer) {
                earlyBlurTimer = setTimeout(() => {
                    earlyBlurTimer = null;
                    const w = getWindow();
                    if (w && !w.isDestroyed() && !w.isFocused()) stepBehindApp();
                }, T.hideMinMs - elapsed + 50);
            }
        };
        win.on('blur', blurHideHandler); // not `once`: keep listening after an early blur
        hideFallbackTimer = setTimeout(hideWindow, T.hideFallbackMs);
    }

    function cancelLauncherHide() {
        if (hideFallbackTimer) { clearTimeout(hideFallbackTimer); hideFallbackTimer = null; }
        if (earlyBlurTimer) { clearTimeout(earlyBlurTimer); earlyBlurTimer = null; }
        const win = getWindow();
        if (blurHideHandler && win && !win.isDestroyed()) win.removeListener('blur', blurHideHandler);
        blurHideHandler = null;
    }

    // After a `hideLauncherNow()` the window is unmapped. As soon as the app exits, it is put BACK at once (fullscreen, BUT without focus), so
    // the desktop shows no longer than until here, with the renderer's `loadingOverlay` still up (branded loading screen). Taking the focus +
    // `app-closed` STAYS delayed: the `steam` wrapper may `exit 0` while Steam/the game is still loading — we do not want to jump in front of
    // it. `showInactive()` (not `show()`), so we do not steal the focus from a window still in front.
    function coverDesktopWithLauncher() {
        const win = getWindow();
        if (!win || win.isDestroyed()) return;
        // Already visible (stepped behind the app, an immediate spawn error, the `steam` wrapper's early `exit 0` before any blur): do not
        // touch the focus — only bring a hidden window back.
        if (typeof win.isVisible === 'function' && win.isVisible()) return;
        if (typeof win.showInactive === 'function') win.showInactive();
        else win.show();
        win.setFullScreen(true);
    }

    return {
        hideLauncherNow, stepBehindApp, scheduleLauncherHide, cancelLauncherHide, coverDesktopWithLauncher,
        hasYielded: () => yielded,
    };
}

module.exports = { createLaunchWindowControl };
