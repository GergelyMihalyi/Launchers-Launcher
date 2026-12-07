// @ts-check
// The per-game "default / on / off" choice (MangoHud, the Proton switches) — ONE vocabulary for the main process and the renderer: the
// mode ↔ the stored value (`true` / `false`; the default is no entry, lib/config/per-game-map.js) and the details row's ✕ cycle.
//
// - main process:  require('../shared/tri-state.js')
// - renderer:      <script src="shared/tri-state.js"> (globals, renderer/globals.d.ts)

(function (root) {
    /** The modes, in the ✕ order of a details row. */
    const TRI_STATE_MODES = Object.freeze(['default', 'on', 'off']);

    /** The mode of a stored value: `true` → 'on', `false` → 'off', anything else (no entry) → 'default'. @param {unknown} value */
    function triStateMode(value) {
        return value === true ? 'on' : value === false ? 'off' : 'default';
    }

    /** The stored value of a mode: 'on' → true, 'off' → false, 'default' → null (no entry); unknown → undefined. @param {unknown} mode */
    function triStateValue(mode) {
        if (mode === 'on') return true;
        if (mode === 'off') return false;
        return mode === 'default' ? null : undefined;
    }

    /** The next mode of the ✕ cycle (an unknown one → 'default'). @param {unknown} mode */
    function nextTriState(mode) {
        const i = TRI_STATE_MODES.indexOf(/** @type {string} */ (mode));
        return TRI_STATE_MODES[(i + 1) % TRI_STATE_MODES.length];
    }

    const api = { TRI_STATE_MODES, triStateMode, triStateValue, nextTriState };
    Object.assign(root, api);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
