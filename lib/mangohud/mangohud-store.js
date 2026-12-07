// @ts-check
'use strict';

// The stored MangoHud choices: the global settings (`mangohud` — the default on/off + the look, lib/mangohud/mangohud-layout.js) and
// the per-game override (`mangohudGames` { <game key>: true|false } — no entry = the global default; the key is the SAME as the
// per-game launch options' key, lib/ipc/launch-ipc.js). Background: docs/dev/mangohud.md

const { MANGOHUD_DEFAULTS, normalizeMangohudSettings, validMangohudPatch } = require('./mangohud-layout.js');
const { createPerGameMap, booleanValue } = require('../config/per-game-map.js');
const { triStateMode, triStateValue } = require('../../shared/tri-state.js');

/**
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} config
 */
function createMangohudStore(config) {
    const perGame = createPerGameMap(config, 'mangohudGames', { normalize: booleanValue });

    function settings() {
        return normalizeMangohudSettings(config.get('mangohud', {}));
    }

    /** A validated patch merged into the settings. @param {unknown} patch */
    function setSettings(patch) {
        if (!validMangohudPatch(patch)) return { ok: false };
        const next = normalizeMangohudSettings({ ...settings(), ...(/** @type {object} */ (patch)) });
        config.set('mangohud', next);
        return { ok: true, settings: next };
    }

    /** The look back to the defaults; the global on/off stays. */
    function resetLook() {
        const next = normalizeMangohudSettings({ ...MANGOHUD_DEFAULTS, enabled: settings().enabled });
        config.set('mangohud', next);
        return { ok: true, settings: next };
    }

    /** @returns {Record<string, boolean>} only valid entries */
    function games() {
        return perGame.all();
    }

    /** The game's own choice (shared/tri-state.js; no entry = 'default'). @param {unknown} key */
    function gameMode(key) {
        return triStateMode(perGame.get(key));
    }

    /** @param {unknown} key @param {unknown} mode 'default' | 'on' | 'off' @returns {{ ok: boolean, mode?: string }} */
    function setGameMode(key, mode) {
        const value = triStateValue(mode);
        if (value === undefined) return { ok: false };
        return perGame.set(key, value).ok ? { ok: true, mode: /** @type {string} */ (mode) } : { ok: false };
    }

    /** Is the overlay on for a game: its own choice, else the global default. @param {string} key */
    function enabledFor(key) {
        const mode = gameMode(key);
        return mode === 'default' ? settings().enabled : mode === 'on';
    }

    return { settings, setSettings, resetLook, games, gameMode, setGameMode, enabledFor };
}

module.exports = { createMangohudStore };
