// @ts-check
'use strict';

// The user quit of the launcher (○ held, PS + ○, the system menu's Quit — every `quit()` handed to the IPC handlers): with the
// `disconnectOnExit` pref on (default), the connected BT controllers are disconnected first (BT has no power-off command — the disconnect is
// the "turn off"; a USB pad is untouched). Bounded and best effort: a stuck `bluetoothctl` never holds the quit. A relaunch (update,
// restart) or a crash does not come through here. Background: docs/dev/devices.md#controllers-off-when-the-launcher-quits

const { withTimeout } = require('../exec.js');
const { QUIT_GAMEPAD_TIMEOUT_MS } = require('../timings.js');

/**
 * @param {Object} deps
 * @param {() => void} deps.quit the plain quit (`app.quit()`)
 * @param {() => Promise<string[]>} deps.disconnectGamepads lib/bluetooth/bluetooth.js — the MACs it disconnected
 * @param {() => boolean} deps.isEnabled the `disconnectOnExit` pref, read at the quit
 * @param {(msg: string) => void} deps.log
 * @returns {() => Promise<void>} the disconnect's failure is only logged; a repeated call gets the running quit
 */
function createUserQuit({ quit, disconnectGamepads, isEnabled, log }) {
    /** @type {Promise<void> | null} */
    let quitting = null;
    return function userQuit() {
        if (quitting) return quitting;
        quitting = (async () => {
            try {
                if (isEnabled()) {
                    const macs = await withTimeout(disconnectGamepads(), QUIT_GAMEPAD_TIMEOUT_MS, 'controller disconnect');
                    if (macs.length) log(`quit: ${macs.length} controller(s) disconnected`);
                }
            } catch (err) {
                log(`quit: controller disconnect failed: ${err && /** @type {Error} */ (err).message}`);
            }
            quit();
        })();
        return quitting;
    };
}

module.exports = { createUserQuit };
