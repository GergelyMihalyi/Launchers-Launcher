// @ts-check
'use strict';

// The startup reveal of the launcher window: the window is created HIDDEN (lib/launch/main-window.js) so its page loads DURING the startup
// output switch, and is shown — straight into fullscreen — only once the outputs settled; the steps that need a mapped window (the KWin
// move) wait for the reveal. Why hidden, and why not the `fullscreen` constructor option: docs/dev/output-tv.md#the-window-during-the-startup-switch

const { withTimeout, toLogger } = require('../exec.js');
const { STARTUP_OUTPUTS_MAX_WAIT_MS } = require('../timings.js');

/**
 * Shows the hidden window in fullscreen. On Linux `setFullScreen(true)` maps a hidden window straight in the fullscreen state — no
 * windowed frame first (checked on a nested KWin, Wayland and X11, Electron 45); the `show()` only covers a platform where it does not.
 * @param {any} win the BrowserWindow
 * @returns {boolean} whether there was a window to show
 */
function revealWindow(win) {
    if (!win || win.isDestroyed()) return false;
    win.setFullScreen(true);
    if (!win.isVisible()) win.show();
    return true;
}

/**
 * @param {{ getWindow: () => any, sendToRenderer: (channel: string) => void, mark: (stage: string) => unknown, log?: any }} deps
 */
function createWindowReveal({ getWindow, sendToRenderer, mark, log }) {
    const emit = toLogger(log);
    let revealed = false;
    /** @type {Array<() => void>} */
    const waiting = [];

    return {
        /**
         * The startup order: `applyOutputs` (`null` in safe mode), capped — a stuck kscreen-doctor / pactl must not keep the window
         * hidden — then the reveal and whatever waited for it. Never throws.
         * @param {(() => Promise<unknown>) | null} applyOutputs
         */
        async revealAfterOutputs(applyOutputs) {
            if (applyOutputs) {
                await withTimeout(Promise.resolve().then(applyOutputs), STARTUP_OUTPUTS_MAX_WAIT_MS, 'startup-outputs')
                    .catch((err) => emit(`Startup outputs error: ${err && err.message ? err.message : err}`));
                mark('outputsApplied');
            }
            if (revealed) return;
            revealed = true;
            revealWindow(getWindow());
            mark('windowShown');
            // the boot splash played unseen while hidden — it starts over (renderer/boot/boot-splash.js)
            sendToRenderer('startup-window-shown');
            for (const fn of waiting.splice(0)) {
                try {
                    fn();
                } catch (err) {
                    emit(`after-reveal step error: ${err && err.message ? err.message : err}`);
                }
            }
        },
        /** Runs `fn` once the window is shown — at once if it already is. @param {() => void} fn */
        afterReveal(fn) {
            if (revealed) fn();
            else waiting.push(fn);
        },
        isRevealed: () => revealed,
    };
}

module.exports = { revealWindow, createWindowReveal };
