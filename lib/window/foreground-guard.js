// @ts-check
'use strict';

// Foreground guard: on a kiosk the launcher is the shell — if the window loses focus NOT because of a game launch (not hidden, no
// launch sequence running), it takes the foreground back (autostart apps started after login rise above the launcher). Under Wayland
// a plain Electron `focus()` may not be enough (KWin focus-stealing prevention) → fallback to the KWin `WindowsRunner` D-Bus path
// (`windowActivate`). `schedule()` is wired to `blur` (debounced); `guard()` can be called/tested directly (no debounce). `raise()` is
// the same taking-back without the guard's conditions: the launcher's own "come forward" moments (back from a game, the menu icon) —
// the window is no longer hidden under a game, so a plain `show()` does not map it on top any more.
// Background: docs/dev/launching.md#foreground-guard-and-do-not-disturb

// = the kiosk window's title (index.html <title>) — the two change together.
const WINDOW_QUERY = 'Launchers Launcher';

/**
 * @param {object} deps
 * @param {() => any} deps.getWindow - the current `BrowserWindow` (may be recreated)
 * @param {() => boolean} deps.getAlwaysOnTop - `alwaysOnTop` config key (the user can turn it off)
 * @param {() => boolean} deps.isLaunchSequenceActive - is a game starting/running (the screen is its own)
 * @param {{ activateWindow: (query: string) => Promise<any> }} deps.windowActivate
 * @param {(msg: string) => void} deps.log
 * @param {number} [deps.delayMs]
 */
function createForegroundGuard({ getWindow, getAlwaysOnTop, isLaunchSequenceActive, windowActivate, log, delayMs = 500 }) {
    let timer = null;
    let forced = false; // a pending `schedule({ force: true })` — a blur's plain schedule meanwhile must not drop it

    // Takes the focus for a visible window that does not have it: `moveTop()` + `focus()` + the KWin activation (fire-and-forget).
    function raise(reason) {
        const win = getWindow();
        if (!win || win.isDestroyed() || !win.isVisible() || win.isFocused()) return;
        log(`Foreground guard: ${reason} — taking it back`);
        try {
            win.moveTop();
            win.focus();
        } catch (err) {
            log(`Foreground guard moveTop/focus error: ${err.message}`);
        }
        windowActivate.activateWindow(WINDOW_QUERY).catch((err) => {
            log(`Foreground guard activateWindow error: ${err.message}`);
        });
    }

    // `force`: the launcher itself has just come back (lib/launch/launch-return.js `bringToFront`) — the user's "keep on top" switch
    // is about other windows rising above it, not about this return, so it does not apply; a new launch meanwhile still does.
    function guard({ force = false } = {}) {
        const win = getWindow();
        if (!win || win.isDestroyed()) return;
        if (!force && !getAlwaysOnTop()) return; // turned off by the user (the `alwaysOnTop` pref)
        if (isLaunchSequenceActive()) return;   // a game is starting/running — the screen is its own
        if (!win.isVisible()) return;           // we are hidden under a game
        if (win.isFocused()) return;            // we already have the focus (it was a passing blur)
        raise(force ? 'the launcher is back without the focus' : 'the launcher lost focus without a game');
    }

    function schedule({ force = false } = {}) {
        if (timer) clearTimeout(timer);
        forced = forced || force;
        timer = setTimeout(() => {
            timer = null;
            const f = forced;
            forced = false;
            guard({ force: f });
        }, delayMs);
    }

    function cancel() {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        forced = false;
    }

    return { schedule, guard, raise, cancel };
}

module.exports = { createForegroundGuard };
