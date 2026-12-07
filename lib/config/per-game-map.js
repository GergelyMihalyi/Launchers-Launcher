// @ts-check
'use strict';

// One per-game setting stored in a config key as `{ <game key>: value }` (the key: shared/game-key.js — `<source>-game-<id>`,
// `retroarch-rom:<path>`): read normalized (an invalid entry is dropped), written under the shared limits (`MAX_GAME_KEY`,
// `MAX_GAMES`), and the default is NO entry. Every such config key is one `PER_GAME_KEYS` row — the RetroArch per-ROM key list
// (lib/games/retroarch-lists.js) and the bug report's counted rows derive from it. Background: docs/dev/config-keys.md#per-game-settings

const MAX_GAME_KEY = 4096; // a RetroArch ROM key carries the path
const MAX_GAMES = 2000;

/**
 * The per-game config keys. `retroarchRom`: a RetroArch ROM may carry it (`retroarch-rom:<path>` — the variant copy carrying one
 * stays in the list); the Proton ones and the PC FPS cap belong to Heroic / Steam games only.
 * @type {ReadonlyArray<{ key: string, retroarchRom: boolean }>}
 */
const PER_GAME_KEYS = Object.freeze([
    { key: 'gameLaunchOptions', retroarchRom: true },
    { key: 'frameGenGames', retroarchRom: true },
    { key: 'frameGenFpsCap', retroarchRom: false },
    { key: 'frameGenFlowScale', retroarchRom: true },
    { key: 'mangohudGames', retroarchRom: true },
    { key: 'protonGames', retroarchRom: false },
    { key: 'protonGameValues', retroarchRom: false },
]);

/**
 * @template T
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} config
 * @param {string} configKey one of `PER_GAME_KEYS`
 * @param {{ normalize: (value: unknown) => T | null, isDefault?: (value: T) => boolean }} spec `normalize`: a stored / incoming value →
 *   the valid value, or null (invalid: dropped when read, refused when set); `isDefault`: a valid value that is not stored (the entry goes)
 */
function createPerGameMap(config, configKey, { normalize, isDefault = () => false }) {
    if (!PER_GAME_KEYS.some((r) => r.key === configKey)) throw new Error(`not a PER_GAME_KEYS row: ${configKey}`);

    /** Every valid, non-default entry. @returns {Record<string, T>} */
    function all() {
        const raw = config.get(configKey, {});
        /** @type {Record<string, T>} */
        const out = {};
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
        for (const [k, v] of Object.entries(raw)) {
            const n = normalize(v);
            if (k && n !== null && !isDefault(n)) out[k] = n;
        }
        return out;
    }

    /** The game's own value, or null (none = the default). @param {unknown} key @returns {T | null} */
    function get(key) {
        if (typeof key !== 'string' || !key) return null;
        const map = all();
        return Object.hasOwn(map, key) ? map[key] : null;
    }

    /**
     * Stores the game's value; `null` or a default value removes the entry.
     * @param {unknown} key @param {unknown} value
     * @returns {{ ok: boolean, value?: T | null, error?: 'invalid-key' | 'invalid-value' | 'too-many' }}
     */
    function set(key, value) {
        if (typeof key !== 'string' || !key || key.length > MAX_GAME_KEY) return { ok: false, error: 'invalid-key' };
        const n = value === null ? null : normalize(value);
        if (value !== null && n === null) return { ok: false, error: 'invalid-value' };
        const map = all();
        if (n === null || isDefault(n)) {
            delete map[key];
        } else {
            if (!Object.hasOwn(map, key) && Object.keys(map).length >= MAX_GAMES) return { ok: false, error: 'too-many' };
            map[key] = n;
        }
        config.set(configKey, map);
        return { ok: true, value: n === null || isDefault(n) ? null : n };
    }

    return { all, get, set };
}

/** A boolean entry (the tri-state's stored value, shared/tri-state.js). @param {unknown} v */
const booleanValue = (v) => (typeof v === 'boolean' ? v : null);

/**
 * A field-wise entry `{ <id>: value }` — only the known ids with a valid value; nothing left = the default.
 * @template V @param {ReadonlyArray<string>} ids @param {(id: string, v: unknown) => boolean} valid
 */
function fieldsValue(ids, valid) {
    return {
        /** @param {unknown} v @returns {Record<string, V> | null} */
        normalize: (v) => {
            if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
            /** @type {Record<string, V>} */
            const out = {};
            for (const id of ids) if (valid(id, /** @type {any} */ (v)[id])) out[id] = /** @type {any} */ (v)[id];
            return out;
        },
        /** @param {Record<string, V>} v */
        isDefault: (v) => Object.keys(v).length === 0,
    };
}

module.exports = { createPerGameMap, booleanValue, fieldsValue, PER_GAME_KEYS, MAX_GAME_KEY, MAX_GAMES };
