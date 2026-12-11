// @ts-check
'use strict';

// Heroic library discovery. For every store (GOG / Epic-legendary / Amazon-nile) there are two files: the store tool's own installed
// list (the authoritative list of ACTUALLY installed apps) and Heroic's "library" cache (title, cover URL of every KNOWN app).
// ⚠️ The `is_installed` field of the library cache is STALE, and `store_cache/{legendary,nile}_install_info.json` is NOT an installed
// list (it caches the install dialog's size info) — both verified on the machine. Background: docs/dev/launchers/heroic.md

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { appConfigRoot } = require('../xdg.js');
const { createTtlCache, GAMES_CACHE_TTL_MS } = require('../ttl-cache.js');
const { readJsonSync } = require('../fs-read.js');
const { sortGamesByName } = require('./shared/game-id.js');

// gog_store/installed.json -> the actually installed GOG appNames (without DLCs).
function parseGogInstalled(data) {
    const list = (data && Array.isArray(data.installed)) ? data.installed : [];
    return list.filter((e) => !e.is_dlc).map((e) => e.appName);
}

// legendaryConfig/legendary/installed.json (legendary's own list) -> the actually installed Epic appNames, without DLCs.
// Shape: { <app_name>: { app_name, title, is_dlc, install_path, … } }.
function parseLegendaryInstalled(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
    return Object.keys(data).filter((k) => {
        const e = data[k];
        return e && typeof e === 'object' && !e.is_dlc;
    });
}

// nile_config/nile/installed.json (nile's own list) -> the actually installed Amazon ids. Shape: [{ id, version, path, … }].
function parseNileInstalled(data) {
    const list = Array.isArray(data) ? data : [];
    return list.map((e) => e && e.id).filter((id) => typeof id === 'string' && id);
}

// The flatpak app ID appears in code ONLY here (test/contracts/flatpak-ids.test.js).
const HEROIC_FLATPAK_ID = 'com.heroicgameslauncher.hgl';

function heroicConfigRoot() {
    return appConfigRoot(HEROIC_FLATPAK_ID, 'heroic'); // native: ~/.config/heroic
}

// --- Cover discovery ---
// Heroic downloads the REMOTE `art_square` / `art_cover` URLs of store_cache/*_library.json into the config's images-cache/ folder,
// file name = `sha256(<url>)` hex (found in the app.asar's `getImageFromCache`: `createHash("sha256").update(realUrl)`).
// `art_square` is the portrait ("box art"); if it is not cached (common for Epic), `art_cover` is the fallback. No cache file -> null,
// never throws.

function heroicImagesCacheDir(heroicRoot) {
    return path.join(heroicRoot, 'images-cache');
}

// listKey: 'games' (GOG) or 'library' (legendary/nile) -> Map<app_name, raw entry>.
function libraryEntriesByName(data, listKey) {
    const list = (data && Array.isArray(data[listKey])) ? data[listKey] : [];
    const m = new Map();
    for (const g of list) if (g && g.app_name) m.set(g.app_name, g);
    return m;
}

function resolveHeroicCover(imagesCacheDir, entry) {
    if (!entry) return null;
    for (const url of [entry.art_square, entry.art_cover]) {
        if (!url || typeof url !== 'string') continue;
        const digest = crypto.createHash('sha256').update(url).digest('hex');
        const p = path.join(imagesCacheDir, digest);
        try {
            if (fs.statSync(p).isFile()) return p;
        } catch (err) {
            // not downloaded -> next candidate
        }
    }
    return null;
}

// The three stores: the store tool's own installed list (authoritative) + Heroic's library cache of the store (title, art).
// `ownTitle`: a title from the installed list itself, for an app the library cache does not know (legendary keeps one).
const STORES = [
    { runner: 'gog', installed: ['gog_store', 'installed.json'], library: 'gog_library.json', listKey: 'games', parseInstalled: parseGogInstalled },
    {
        runner: 'legendary', installed: ['legendaryConfig', 'legendary', 'installed.json'], library: 'legendary_library.json', listKey: 'library',
        parseInstalled: parseLegendaryInstalled, ownTitle: (/** @type {any} */ data, /** @type {string} */ appName) => data[appName].title,
    },
    { runner: 'nile', installed: ['nile_config', 'nile', 'installed.json'], library: 'nile_library.json', listKey: 'library', parseInstalled: parseNileInstalled },
];

/** @typedef {{ title?: string, art_square?: string, art_cover?: string }} LibraryEntry */
/** @type {Map<string, { stamp: string, index: Map<string, LibraryEntry> }>} library cache path → its slim index */
const libraryIndexes = new Map();

// The library cache of a store holds every KNOWN app with its full store record (megabytes for a big Epic library) — parsed again
// only when the file changed, and only the title + art URLs of each app are kept.
/** @param {string} file @param {string} listKey @returns {Map<string, LibraryEntry>} */
function libraryIndex(file, listKey) {
    let st;
    try {
        st = fs.statSync(file);
    } catch {
        libraryIndexes.delete(file);
        return new Map();
    }
    const stamp = `${st.mtimeMs}:${st.size}`;
    const hit = libraryIndexes.get(file);
    if (hit && hit.stamp === stamp) return hit.index;
    const data = readJsonSync(file);
    const index = new Map();
    for (const [appName, e] of libraryEntriesByName(data, listKey)) index.set(appName, { title: e.title, art_square: e.art_square, art_cover: e.art_cover });
    if (data) libraryIndexes.set(file, { stamp, index }); // an unreadable file is not remembered — the next look tries again
    return index;
}

// Merging the store sources — a missing installed list (the store was never used on this machine, e.g. nile/Amazon here) is skipped
// as best effort, not an error.
function findInstalledGames(heroicRoot) {
    const games = [];
    const imagesDir = heroicImagesCacheDir(heroicRoot);
    for (const store of STORES) {
        const installed = readJsonSync(path.join(heroicRoot, ...store.installed));
        if (!installed) continue;
        const entries = libraryIndex(path.join(heroicRoot, 'store_cache', store.library), store.listKey);
        for (const appName of store.parseInstalled(installed)) {
            const entry = entries.get(appName);
            const name = (entry && entry.title) || (store.ownTitle && store.ownTitle(installed, appName)) || appName;
            games.push({ appName, name, runner: store.runner, cover: resolveHeroicCover(imagesDir, entry) });
        }
    }
    return sortGamesByName(games);
}

// TTL-cached variant for the `list-games` IPC — the raw `findInstalledGames` stays pure for tests.
const findInstalledGamesCached = createTtlCache(findInstalledGames, GAMES_CACHE_TTL_MS);

module.exports = {
    HEROIC_FLATPAK_ID,
    parseGogInstalled,
    parseLegendaryInstalled,
    parseNileInstalled,
    libraryEntriesByName,
    findInstalledGames,
    findInstalledGamesCached,
    heroicImagesCacheDir,
    resolveHeroicCover,
    heroicConfigRoot,
};
