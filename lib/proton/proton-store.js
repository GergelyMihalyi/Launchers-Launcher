// @ts-check
'use strict';

// The stored Proton switch choices: the global defaults (`protonDefaults` { <switch id>: boolean } — all off unless set; reached from the
// renderer as a pref, lib/prefs.js `PREFS`) and the per-game override (`protonGames` { <game key>: { <switch id>: boolean } } — no
// entry = the default; the key is the Heroic game's `heroic-game-<appName>`, the same as MangoHud's / frame generation's) + the per-game
// values (`protonGameValues` { <game key>: { <value id>: string } } — no entry = automatic; per game only, and not portable: a monitor's
// connector and the FSR4 version that suits the GPU belong to the machine).
// Background: docs/dev/proton.md

const { PROTON_SWITCH_IDS, PROTON_VALUE_IDS, normalizeProtonFlags, validProtonValue } = require('./proton-switches.js');
const { createPerGameMap, fieldsValue } = require('../config/per-game-map.js');
const { triStateValue } = require('../../shared/tri-state.js');

/**
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} config
 */
function createProtonStore(config) {
    /** @type {ReturnType<typeof createPerGameMap<Record<string, boolean>>>} */
    const switches = createPerGameMap(config, 'protonGames', fieldsValue(PROTON_SWITCH_IDS, (_id, v) => typeof v === 'boolean'));
    /** @type {ReturnType<typeof createPerGameMap<Record<string, string>>>} */
    const values = createPerGameMap(config, 'protonGameValues', fieldsValue(PROTON_VALUE_IDS, validProtonValue));

    /** @returns {Record<string, boolean>} every switch, in table order */
    function defaults() {
        return normalizeProtonFlags(config.get('protonDefaults', {}));
    }

    /** A field-level merge (only known ids with boolean values). @param {unknown} partial @returns {Record<string, boolean>} */
    function setDefaults(partial) {
        const p = partial && typeof partial === 'object' && !Array.isArray(partial) ? /** @type {Record<string, unknown>} */ (partial) : {};
        const next = defaults();
        for (const id of PROTON_SWITCH_IDS) if (typeof p[id] === 'boolean') next[id] = p[id];
        config.set('protonDefaults', next);
        return next;
    }

    /** @returns {Record<string, Record<string, boolean>>} only valid entries */
    function games() {
        return switches.all();
    }

    /** The game's own choices (no entry = the default). @param {unknown} key @returns {Record<string, boolean>} */
    function gameOverrides(key) {
        return switches.get(key) || {};
    }

    /**
     * One switch of a game: 'default' removes its field (shared/tri-state.js).
     * @param {unknown} key @param {unknown} id @param {unknown} mode @returns {{ ok: boolean }}
     */
    function setGameMode(key, id, mode) {
        const on = triStateValue(mode);
        if (typeof id !== 'string' || !PROTON_SWITCH_IDS.includes(id) || on === undefined) return { ok: false };
        const flags = { ...gameOverrides(key) };
        if (on === null) delete flags[id];
        else flags[id] = on;
        return { ok: switches.set(key, flags).ok };
    }

    /** The game's own values (no entry = automatic). @param {unknown} key @returns {Record<string, string>} */
    function gameValues(key) {
        return values.get(key) || {};
    }

    /** `''` = automatic (the field is removed). @param {unknown} key @param {unknown} id @param {unknown} value @returns {{ ok: boolean }} */
    function setGameValue(key, id, value) {
        if (typeof id !== 'string' || !PROTON_VALUE_IDS.includes(id)) return { ok: false };
        if (value !== '' && !validProtonValue(id, value)) return { ok: false };
        const next = { ...gameValues(key) };
        if (value === '') delete next[id];
        else next[id] = /** @type {string} */ (value);
        return { ok: values.set(key, next).ok };
    }

    return { defaults, setDefaults, games, gameOverrides, setGameMode, gameValues, setGameValue };
}

module.exports = { createProtonStore };
