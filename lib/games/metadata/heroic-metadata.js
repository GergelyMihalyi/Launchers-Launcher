// @ts-check
'use strict';

// The game details metadata of a Heroic game (GOG / Epic / Amazon, by the entry's `runner`), from three offline layers Heroic and its
// store tools already keep on disk (no network): `store_cache/<store>_library.json` (developer, description, genres, release date, store
// link + the landscape `art_cover` as `hero` when Heroic already cached it — `images-cache/sha256(url)`, see
// lib/launchers/heroic-library.js); the store tool's own fuller library (Amazon: nile's `library.json` — the long description instead of
// the Heroic copy's one-line blurb); and Heroic's GOG gamesdb cache `store_cache/gog_api_info.json` (GOG + the opened Epic games: the
// year, plus whatever the library lacks). The files are read asynchronously and cached by mtime; a missing / broken one is an empty layer.
// The game modes (`single-player`, `split-screen` …: Amazon's own library, GOG's gamesdb) only feed the Games panel filter (`facts`).
// Part of lib/games/metadata/game-metadata.js.

const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { clipText } = require('../../text.js');
const { plainText } = require('./steam-metadata.js');

// Heroic runner → its library file + the list key inside it, the store tool's own library (relative to the Heroic config root; null =
// none) and the platform prefix of its gamesdb cache keys (`<platform>_<appName>`; null = Heroic keeps none).
const HEROIC_LIBRARIES = {
    legendary: { file: 'legendary_library.json', listKey: 'library', ownLibrary: null, gamesDb: 'epic' },
    gog: { file: 'gog_library.json', listKey: 'games', ownLibrary: null, gamesDb: 'gog' },
    nile: { file: 'nile_library.json', listKey: 'library', ownLibrary: ['nile_config', 'nile', 'library.json'], gamesDb: null },
};
const GAMES_DB_FILE = 'gog_api_info.json';

const MAX_DESCRIPTION = 700;
const MAX_GENRES = 4;

/**
 * @typedef {{ developer?: string, description?: string, genres?: string[], year?: number, storeUrl?: string, artCover?: string,
 *   modes?: string[] }} HeroicMeta
 */

/** The year of an ISO-like date string (`2017-07-11T00:00:00Z`), or 0. @param {unknown} v */
function yearOf(v) {
    const m = typeof v === 'string' ? /^(19[5-9]\d|20\d\d)-/.exec(v) : null;
    return m ? Number(m[1]) : 0;
}

/** At most `MAX_GENRES` non-empty genre names. @param {unknown[]} list @param {(g: any) => unknown} [name] */
function genreNames(list, name = (g) => g) {
    return (Array.isArray(list) ? list : []).map((g) => clipText(name(g), 40)).filter(Boolean).slice(0, MAX_GENRES);
}

/** Game mode names / slugs (`Split screen`, `split-screen`) → slugs, at most 8. @param {unknown[]} list @param {(m: any) => unknown} [name] */
function modeSlugs(list, name = (m) => m) {
    return [...new Set((Array.isArray(list) ? list : []).map((m) => {
        const v = name(m);
        return typeof v === 'string' ? v.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '';
    }).filter(Boolean))].slice(0, 8);
}

/** The non-empty fields only (an empty string / list / 0 is "not known"). @param {HeroicMeta} m @returns {HeroicMeta} */
function compact(m) {
    return Object.fromEntries(Object.entries(m).filter(([, v]) => (Array.isArray(v) ? v.length > 0 : !!v)));
}

/**
 * `appName → { developer, description, genres, year, storeUrl, artCover }` (the known fields only) from the text of a Heroic
 * `<store>_library.json` (`listKey`: `library` — Epic / Amazon, `games` — GOG). Pure. (≠ `libraryIndex` of heroic-library.js —
 * that one keeps only the title + art URLs for the list.)
 * @param {string} text
 * @param {string} [listKey]
 * @returns {Map<string, HeroicMeta>}
 */
function parseHeroicStoreMeta(text, listKey = 'library') {
    const map = new Map();
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        return map;
    }
    const lib = parsed && Array.isArray(parsed[listKey]) ? parsed[listKey] : [];
    for (const g of lib) {
        if (!g || typeof g.app_name !== 'string') continue;
        const extra = g.extra && typeof g.extra === 'object' ? g.extra : {};
        const about = extra.about || {};
        // Epic / GOG: `extra.about.description`; Amazon: a top-level `description` (only nile's one-line blurb — its own library has more).
        const description = clipText(about.description || about.shortDescription || g.description, MAX_DESCRIPTION);
        // The "description" is often just the title repeated — that is not metadata.
        const useful = description && description.toLowerCase() !== String(g.title || '').toLowerCase() ? description : '';
        // The landscape art's URL — Heroic caches the downloaded file as `images-cache/sha256(url)` (see heroic-library.js).
        const artCover = typeof g.art_cover === 'string' && /^https?:\/\//.test(g.art_cover) ? g.art_cover : '';
        const meta = compact({
            developer: clipText(g.developer, 120),
            description: useful,
            genres: genreNames(extra.genres),
            year: yearOf(extra.releaseDate),
            storeUrl: clipText(extra.storeUrl || g.store_url, 300),
            artCover,
        });
        if (Object.keys(meta).length) map.set(g.app_name, meta);
    }
    return map;
}

/**
 * nile's own `library.json` (an array of Amazon entitlements) → `productId → { developer, description, genres, year }`. Pure.
 * @param {string} text
 * @returns {Map<string, HeroicMeta>}
 */
function parseNileLibrary(text) {
    const map = new Map();
    let list;
    try {
        list = JSON.parse(text);
    } catch {
        return map;
    }
    for (const e of Array.isArray(list) ? list : []) {
        const product = e && e.product;
        if (!product || typeof product.id !== 'string') continue;
        const details = (product.productDetail && product.productDetail.details) || {};
        const description = clipText(product.description, MAX_DESCRIPTION);
        const meta = compact({
            developer: clipText(details.developer, 120),
            description: description.toLowerCase() !== String(product.title || '').toLowerCase() ? description : '',
            genres: genreNames(details.genres),
            year: yearOf(details.releaseDate),
            modes: modeSlugs(details.gameModes),
        });
        if (Object.keys(meta).length) map.set(product.id, meta);
    }
    return map;
}

/** A gamesdb localized value (`{ "*": …, "en-US": … }`) or a plain string → string. @param {unknown} v */
function localized(v) {
    if (typeof v === 'string') return v;
    if (!v || typeof v !== 'object') return '';
    const o = /** @type {Record<string, unknown>} */ (v);
    const s = o['*'] || o['en-US'] || Object.values(o).find((x) => typeof x === 'string');
    return typeof s === 'string' ? s : '';
}

/**
 * Heroic's GOG gamesdb cache (`store_cache/gog_api_info.json`: `{ "<platform>_<id>": release, "__timestamp…": … }` — the GOG Galaxy
 * gamesdb answer per store release) → `"<platform>_<id>" → { developer, description, genres, year }`. The summary is HTML (markup
 * stripped); the year is the game's first release, else this release's. Pure.
 * @param {string} text
 * @returns {Map<string, HeroicMeta>}
 */
function parseGamesDbCache(text) {
    const map = new Map();
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        return map;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return map;
    for (const [key, r] of Object.entries(parsed)) {
        if (key.startsWith('__') || !r || typeof r !== 'object') continue;
        const game = r.game && typeof r.game === 'object' ? r.game : {};
        const dev = Array.isArray(game.developers) ? game.developers.find((d) => d && localized(d.name)) : null;
        const meta = compact({
            developer: dev ? clipText(localized(dev.name), 120) : '',
            description: plainText(localized(r.summary) || localized(game.summary)),
            genres: genreNames(game.genres, (g) => g && localized(g.name)),
            year: yearOf(game.first_release_date) || yearOf(r.first_release_date),
            modes: modeSlugs(Array.isArray(game.game_modes) ? game.game_modes : r.game_modes, (m) => m && (m.slug || localized(m.name))),
        });
        if (Object.keys(meta).length) map.set(key, meta);
    }
    return map;
}

/** The layers merged field by field — a later layer's known field wins. @param {(HeroicMeta | undefined)[]} layers @returns {HeroicMeta} */
function mergeLayers(layers) {
    return Object.assign({}, ...layers.filter(Boolean));
}

/** @param {{ heroicConfigRoot: () => string }} deps */
function createHeroicMetadata({ heroicConfigRoot }) {
    /** @type {Map<string, { mtimeMs: number, map: Map<string, HeroicMeta> }>} file path → its parsed map */
    const cache = new Map();
    /** @type {Map<string, Promise<Map<string, HeroicMeta>>>} file path → its read in flight (a facets build asks per game at once) */
    const reading = new Map();

    // A file's parsed map, re-read only when its mtime changed; a missing / unreadable file → an empty map. Concurrent asks share one read.
    /** @param {string} file @param {(text: string) => Map<string, HeroicMeta>} parse */
    function layer(file, parse) {
        const inFlight = reading.get(file);
        if (inFlight) return inFlight;
        const p = readLayer(file, parse).finally(() => reading.delete(file));
        reading.set(file, p);
        return p;
    }

    /** @param {string} file @param {(text: string) => Map<string, HeroicMeta>} parse */
    async function readLayer(file, parse) {
        let st;
        try {
            st = await fsp.stat(file);
        } catch {
            cache.delete(file);
            return new Map();
        }
        const hit = cache.get(file);
        if (hit && hit.mtimeMs === st.mtimeMs) return hit.map;
        const text = await fsp.readFile(file, 'utf8').catch(() => null);
        if (text === null) return new Map(); // a read error is not cached — the next look tries again
        const map = parse(text);
        cache.set(file, { mtimeMs: st.mtimeMs, map });
        return map;
    }

    /** Every layer of `{ appName, runner }` merged (`{}` = nothing known). @param {Record<string, any>} params @param {string} root */
    async function merged(params, root) {
        const lib = HEROIC_LIBRARIES[params.runner] || HEROIC_LIBRARIES.legendary;
        const [store, own, gamesDb] = await Promise.all([
            layer(path.join(root, 'store_cache', lib.file), (t) => parseHeroicStoreMeta(t, lib.listKey)),
            lib.ownLibrary ? layer(path.join(root, ...lib.ownLibrary), parseNileLibrary) : new Map(),
            lib.gamesDb ? layer(path.join(root, 'store_cache', GAMES_DB_FILE), parseGamesDbCache) : new Map(),
        ]);
        // The gamesdb only fills gaps; the store tool's own library is the fullest for what it has.
        return mergeLayers([
            lib.gamesDb ? gamesDb.get(`${lib.gamesDb}_${params.appName}`) : undefined, store.get(params.appName), own.get(params.appName),
        ]);
    }

    /** The Games panel filter's facts of `{ appName, runner }`: `{ genres?, modes? }`. @param {Record<string, any>} params */
    async function facts(params) {
        if (!params || typeof params.appName !== 'string') return {};
        const { genres, modes } = await merged(params, heroicConfigRoot());
        return compact({ genres, modes });
    }

    /** The details metadata of `{ appName, runner }`, or null. @param {Record<string, any>} params */
    async function get(params) {
        if (!params || typeof params.appName !== 'string') return null;
        const root = heroicConfigRoot();
        const all = await merged(params, root);
        const { artCover, modes, ...meta } = all;
        if (!Object.keys(all).length) return null;
        // The landscape art (the sidebar's selected game) — only if Heroic already cached it (offline).
        if (artCover) {
            const hero = path.join(root, 'images-cache', crypto.createHash('sha256').update(artCover).digest('hex'));
            if (await fsp.access(hero).then(() => true, () => false)) return { ...meta, hero };
        }
        return Object.keys(meta).length ? meta : null;
    }

    return { get, facts };
}

module.exports = { createHeroicMetadata, parseHeroicStoreMeta, parseNileLibrary, parseGamesDbCache, HEROIC_LIBRARIES };
