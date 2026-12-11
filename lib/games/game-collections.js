// @ts-check
'use strict';

// The user's own game collections (`gameCollections` config key — "Couch co-op", "For the kids", …): named game lists, each one its own
// sidebar menu row and a chip of the Games panel. `[{ id: 'collection-<x>', name, icon, games: [entry] }]`, an entry in the
// `favoriteGames` shape (`{ key, name, cover, kind, params }`, the same key scheme), so the launch, the details view and the cover filling
// of the favorites work on it unchanged. A store over the injected `config`; the IPC (+ covers, push) is lib/ipc/game-collections-ipc.js.

const { cleanGameEntry } = require('../recent/favorite-games.js');
const { SECTION_ICONS, SECTION_NAME_MAX } = require('../launcher-list/launcher-list.js');
const { str } = require('../validate.js');
const { logError } = require('../exec.js');

const COLLECTION_ID_RE = /^collection-[a-z0-9]{1,24}$/;
const COLLECTIONS_MAX = 12;
// A collection is a short, hand-picked list (a strip on the home screen), not a second library.
const COLLECTION_GAMES_MAX = 50;
const DEFAULT_COLLECTION_ICON = 'folder';

/** The trimmed, length-capped name, or '' (not a string / blank). */
function cleanName(v) {
    return typeof v === 'string' ? v.trim().slice(0, SECTION_NAME_MAX) : '';
}

/**
 * The stored list validated: a bad id / blank name / repeated id dropped, unknown icon → the default, the games deduplicated by key and
 * capped. Pure.
 * @returns {Array<{ id: string, name: string, icon: string, games: any[] }>}
 */
function normalizeCollections(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const x of raw) {
        if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !COLLECTION_ID_RE.test(x.id) || seen.has(x.id)) continue;
        const name = cleanName(x.name);
        if (!name) continue;
        seen.add(x.id);
        const keys = new Set();
        const games = (Array.isArray(x.games) ? x.games : [])
            .filter((g) => g && typeof g.key === 'string' && g.key && !keys.has(g.key) && keys.add(g.key))
            .slice(0, COLLECTION_GAMES_MAX);
        out.push({ id: x.id, name, icon: SECTION_ICONS.includes(x.icon) ? x.icon : DEFAULT_COLLECTION_ICON, games });
        if (out.length >= COLLECTIONS_MAX) break;
    }
    return out;
}

/**
 * The settings import's merge (lib/config/config-transfer.js — user decision 2026-12-08: the collections of this machine stay): an
 * imported collection with the same id or the same name (case ignored) gets its games after the local ones (deduplicated, up to
 * COLLECTION_GAMES_MAX), any other is added after the local ones (up to COLLECTIONS_MAX). The imported games pass `cleanGameEntry`. Pure.
 * @param {unknown} local @param {unknown[]} imported
 */
function mergeCollections(local, imported) {
    const out = normalizeCollections(local).map((c) => ({ ...c, games: [...c.games] }));
    for (const inc of normalizeCollections(imported)) {
        const games = inc.games.map(cleanGameEntry).filter(Boolean);
        const same = out.find((c) => c.id === inc.id || c.name.toLowerCase() === inc.name.toLowerCase());
        if (!same) {
            if (out.length < COLLECTIONS_MAX) out.push({ ...inc, games });
            continue;
        }
        const keys = new Set(same.games.map((g) => g.key));
        same.games = [...same.games, ...games.filter((g) => !keys.has(g.key) && keys.add(g.key))].slice(0, COLLECTION_GAMES_MAX);
    }
    return out;
}

/** A fresh id not in `list` (`collection-<base36 time>`, +n on a clash). Pure. */
function newCollectionId(list, now = Date.now()) {
    const have = new Set((list || []).map((x) => x.id));
    let n = now;
    let id = `collection-${n.toString(36)}`;
    while (have.has(id)) id = `collection-${(++n).toString(36)}`;
    return id;
}

/**
 * @param {Object} deps
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} deps.config
 * @param {import('../types.js').Logger} deps.log
 * @param {() => number} [deps.now]
 */
function createGameCollections({ config, log, now = Date.now }) {
    function read() {
        return normalizeCollections(config.get('gameCollections', []));
    }

    /** Writes `next`; `{ ok: true, collections }` or `{ ok: false, error: 'save-failed', collections: <the old list> }`. */
    function write(next, prev, what) {
        try {
            config.set('gameCollections', next);
        } catch (err) {
            logError(log, `Game collection save failed (${what})`, err);
            return { ok: false, error: 'save-failed', collections: prev };
        }
        return { ok: true, collections: next };
    }

    /**
     * Create (no `id`) or rename / re-icon (`id` of an existing one) — its games stay. A create may bring its first game (`game`, the
     * details view's "＋ New collection"). `{ ok, collections, id?, error?, max? }` — `error: 'limit'` (+ `max`) at COLLECTIONS_MAX.
     */
    function save(payload) {
        const req = payload && typeof payload === 'object' ? payload : {};
        const cur = read();
        const name = cleanName(req.name);
        if (!name) return { ok: false, error: 'invalid', collections: cur };
        const icon = SECTION_ICONS.includes(req.icon) ? req.icon : DEFAULT_COLLECTION_ICON;
        const id = str(req.id, 40);
        if (id) {
            if (!cur.some((x) => x.id === id)) return { ok: false, error: 'missing', collections: cur };
            const res = write(cur.map((x) => (x.id === id ? { ...x, name, icon } : x)), cur, 'rename');
            return { ...res, id };
        }
        if (cur.length >= COLLECTIONS_MAX) return { ok: false, error: 'limit', max: COLLECTIONS_MAX, collections: cur };
        const game = cleanGameEntry(req.game);
        const fresh = { id: newCollectionId(cur, now()), name, icon, games: game ? [game] : [] };
        const res = write([...cur, fresh], cur, 'create');
        return { ...res, id: fresh.id };
    }

    /** Deletes a collection (only the list — the games themselves are untouched). `{ ok, collections }`. */
    function remove(id) {
        const cur = read();
        if (!cur.some((x) => x.id === id)) return { ok: false, error: 'missing', collections: cur };
        return write(cur.filter((x) => x.id !== id), cur, 'remove');
    }

    /**
     * Puts the game into the collection (at the front — newest first, like the favorites) or takes it out if it is in already.
     * `{ ok, added, collections, error?, max? }` — `error: 'full'` (+ `max`) at COLLECTION_GAMES_MAX games.
     */
    function toggleGame(payload) {
        const req = payload && typeof payload === 'object' ? payload : {};
        const cur = read();
        const col = cur.find((x) => x.id === req.id);
        const game = cleanGameEntry(req.entry);
        if (!col || !game) return { ok: false, added: false, error: col ? 'invalid' : 'missing', collections: cur };
        const has = col.games.some((g) => g.key === game.key);
        if (!has && col.games.length >= COLLECTION_GAMES_MAX) {
            return { ok: false, added: false, error: 'full', max: COLLECTION_GAMES_MAX, collections: cur };
        }
        const games = has ? col.games.filter((g) => g.key !== game.key) : [game, ...col.games];
        const res = write(cur.map((x) => (x.id === col.id ? { ...x, games } : x)), cur, 'toggle');
        return { ...res, added: res.ok && !has };
    }

    return { read, save, remove, toggleGame };
}

module.exports = {
    createGameCollections, normalizeCollections, mergeCollections, newCollectionId,
    COLLECTIONS_MAX, COLLECTION_GAMES_MAX, DEFAULT_COLLECTION_ICON,
};
