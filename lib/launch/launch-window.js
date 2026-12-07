// @ts-check
'use strict';

// The launcher window around a launch: it hides once the launched app has taken the focus (on `blur`, with the early-blur guard and a
// fallback timer), and covers the desktop again — shown, but without the focus — the moment the app exits. Taking the focus back
// (`bringToFront`) stays in the state machine (lib/launch/launch-controller.js): it also closes the session.
// Background: docs/dev/launching.md#the-launch-state-machine

/**
 * @param {Object} deps
 * @param {() => any} deps.getWindow        BrowserWindow | null (the window may be recreated)
 * @param {() => void} deps.onLauncherHidden e.g. stop the "● RUNNING" poller
 * @param {{ hideMinMs: number, hideFallbackMs: number }} deps.timings
 * @param {() => number} deps.now           monotonic clock
 */
function createLaunchWindowControl(deps) {
    const { getWindow, onLauncherHidden, timings: T, now } = deps;
    let hideFallbackTimer = null;
    let earlyBlurTimer = null;
    let blurHideHandler = null;
    let launchStartedAt = 0;

    function hideLauncherNow() {
        cancelLauncherHide();
        onLauncherHidden();
        const win = getWindow();
        if (win && !win.isDestroyed()) win.hide();
    }

    function scheduleLauncherHide() {
        cancelLauncherHide();
        const win = getWindow();
        if (!win) return;
        launchStartedAt = now();
        blurHideHandler = () => {
            const elapsed = now() - launchStartedAt;
            if (elapsed >= T.hideMinMs) {
                hideLauncherNow();
                return;
            }
            // Early blur: wait until the minimum, and only hide if we have still lost the focus by then (so the app
            // really took it, not a passing OSD).
            if (!earlyBlurTimer) {
                earlyBlurTimer = setTimeout(() => {
                    earlyBlurTimer = null;
                    const w = getWindow();
                    if (w && !w.isDestroyed() && !w.isFocused()) hideLauncherNow();
                }, T.hideMinMs - elapsed + 50);
            }
        };
        win.on('blur', blurHideHandler); // not `once`: keep listening after an early blur
        hideFallbackTimer = setTimeout(hideLauncherNow, T.hideFallbackMs);
    }

    function cancelLauncherHide() {
        if (hideFallbackTimer) { clearTimeout(hideFallbackTimer); hideFallbackTimer = null; }
        if (earlyBlurTimer) { clearTimeout(earlyBlurTimer); earlyBlurTimer = null; }
        const win = getWindow();
        if (blurHideHandler && win && !win.isDestroyed()) win.removeListener('blur', blurHideHandler);
        blurHideHandler = null;
    }

    // We fully hid the launcher window on `blur` while the game was running. As soon as the game exits, the window is put BACK immediately
    // (fullscreen, BUT without focus) — so the user does not see the desktop until the delayed `bringToFront()`, but the renderer's
    // `loadingOverlay` still being shown (branded loading screen). Taking the focus + `app-closed` STAYS delayed: the `steam` wrapper may
    // `exit 0` while Steam/the game is still loading — we do not want to jump in front of it. `showInactive()` (not `show()`), so we do not
    // steal the focus from a window still in front.
    function coverDesktopWithLauncher() {
        const win = getWindow();
        if (!win || win.isDestroyed()) return;
        // If it is already visible (e.g. an immediate spawn error, or the `steam` wrapper's early `exit 0` where we did not even hide it), do
        // not touch the focus — only bring a hidden window back.
        if (typeof win.isVisible === 'function' && win.isVisible()) return;
        if (typeof win.showInactive === 'function') win.showInactive();
        else win.show();
        win.setFullScreen(true);
    }

    return { hideLauncherNow, scheduleLauncherHide, cancelLauncherHide, coverDesktopWithLauncher };
}

module.exports = { createLaunchWindowControl };
