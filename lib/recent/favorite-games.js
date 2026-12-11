// @ts-check
'use strict';

// The pinned favorite games (`favoriteGames` config key): read, pin / unpin, and the manual order (the sidebar Favorites strip's held □ →
// ◀▶ → ✕, renderer/sidebar/sidebar-favorites.js). The key is a plain array of `{ key, name, cover, kind, params }` entries — the `key`
// format matches `recentGames` (`steam-game-<appid>` / `heroic-game-<appName>` / `retroarch:<system>:<label>`); the array order IS the
// shown order (a new pin goes to the front).

const { arrayOf, str, primitiveMap, PATH_MAX } = require('../validate.js');
const { orderFavoritesByKeys } = require('../../shared/favorite-order.js'); // the renderer's move draft follows the same rule

// Upper limit of favorite games pinnable in the games panel — a "★ Favorites" filter grid, not an endless list.
const MAX_FAVORITE_GAMES = 24;

// A favorite entry coming from the renderer goes into the config → filtered by type + size (with the shared lib/validate.js): `key` is a
// non-empty string, `params` only holds primitive values.
const FAV_TEXT_MAX = 300;

// One game entry of a stored game list (`favoriteGames`, the `gameCollections` lists — lib/games/game-collections.js) from a renderer
// payload: `{ key, name, cover, kind, params }`, every field type- and size-checked; no usable `key` → null.
function cleanGameEntry(entry) {
    const key = entry && str(entry.key, FAV_TEXT_MAX);
    if (!key) return null;
    return {
        key,
        name: str(entry.name, FAV_TEXT_MAX) || key,
        cover: str(entry.cover, PATH_MAX),
        kind: str(entry.kind, 40),
        params: primitiveMap(entry.params),
    };
}

/**
 * The settings import's merge (lib/config/config-transfer.js — user decision 2026-12-08: the pins of this machine stay): the local list
 * keeps its order, an imported game not pinned here yet goes after it, up to MAX_FAVORITE_GAMES. The imported entries are file data —
 * each passes `cleanGameEntry`. Pure.
 * @param {unknown} local @param {unknown[]} imported
 */
function mergeFavoriteGames(local, imported) {
    const out = (Array.isArray(local) ? local : []).filter((e) => e && e.key);
    const keys = new Set(out.map((e) => e.key));
    for (const entry of imported.map(cleanGameEntry)) {
        if (entry && !keys.has(entry.key)) {
            keys.add(entry.key);
            out.push(entry);
        }
    }
    return out.slice(0, MAX_FAVORITE_GAMES);
}

/**
 * @param {Object} deps
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} deps.config
 * @param {(msg: string) => void} [deps.log]
 */
function createFavoriteGames({ config, log = () => {} }) {
    function getFavoriteGames() {
        const list = config.get('favoriteGames', []);
        return Array.isArray(list) ? list.filter((e) => e && e.key) : [];
    }

    function save(list, what) {
        try {
            config.set('favoriteGames', list);
            return true;
        } catch (err) {
            log(`Favorite game ${what} failed: ${err.message}`);
            return false;
        }
    }

    // Pin/unpin: if `key` is already pinned, unpins it; otherwise puts it at the front. Returns the new state (`favorited`) + the fresh list —
    // the caller sends that to the renderer.
    function toggleFavoriteGame(entry) {
        const cur = getFavoriteGames();
        const clean = cleanGameEntry(entry);
        if (!clean) return { favorited: false, list: cur };
        const has = cur.some((e) => e.key === clean.key);
        const list = has ? cur.filter((e) => e.key !== clean.key) : [clean, ...cur].slice(0, MAX_FAVORITE_GAMES);
        save(list, 'save');
        return { favorited: !has, list };
    }

    // The manual order: `keys` = the favorites' keys in the wanted order (from the renderer — validated here). Only writes when the order
    // changed. `{ ok, list }` — `ok: false` = the write failed, `list` is then the stored (old) order.
    function setFavoriteOrder(keys) {
        const cur = getFavoriteGames();
        const list = orderFavoritesByKeys(cur, arrayOf(keys, (k) => str(k, FAV_TEXT_MAX), MAX_FAVORITE_GAMES * 2));
        if (list.every((e, i) => e === cur[i])) return { ok: true, list: cur };
        return save(list, 'order save') ? { ok: true, list } : { ok: false, list: cur };
    }

    return { getFavoriteGames, toggleFavoriteGame, setFavoriteOrder };
}

module.exports = { createFavoriteGames, cleanGameEntry, mergeFavoriteGames, MAX_FAVORITE_GAMES };
