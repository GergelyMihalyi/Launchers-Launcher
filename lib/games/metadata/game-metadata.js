// @ts-check
'use strict';

// Metadata of the game details (the details overlay + the sidebar layout's games view) — ONE provider per source kind (`providers`):
//   - steam: steam-metadata.js — the client's offline caches (achievements, description, developer, screenshots, the hero + its logo in
//     both cache layouts) + the store API (description, genres, year, developer) only with the `coverDownload` switch, disk-cached.
//   - heroic (GOG / Epic / Amazon, by the entry's `runner`): heroic-metadata.js — the store library files (+ the cached landscape art).
//   - retroarch: genre / developer / year / max. players (+ a description where there is one) from RetroArch's own content database
//     (retroarch-metadata.js; a local index built in the background, `refreshGameMetadata`) + the screenshots RetroArch took of the
//     ROM. NO `hero`: libretro has no landscape cover art, only in-game snaps — the portrait boxart stays (user decision 2026-12-05).
//   - the registry emulators, from their descriptor's `metadata` field (lib/launchers/emulator-sources/ — a new emulator needs no branch
//     here): `gametdb` → GameTDB (gametdb-metadata.js; a local index built in the background, `refreshGameMetadata`), `nlib` →
//     api.nlib.cc (nlib-metadata.js; the banner `hero`), `recomp` → RecompLauncher's own catalog copy (recomp-metadata.js; text from disk,
//     the `hero` + `logo` from its picture cache or downloaded on demand), `rdb` → RetroArch's database by the disc serial
//     (rdb-serial-metadata.js; a local index built in the background), `psGameDb` → DuckStation's own `gamedb.yaml`
//     (ps-gamedb-metadata.js); + the descriptor's `screenshots(params, name)` folders.
// SCREENSHOTS are only what the launcher / emulator saved itself (local-screenshots.js; user decision 2026-12-04 — never downloaded).
// `facts` = the same providers' data for the Games panel filter (lib/games/facets/game-facets.js): from their caches only — no network,
// no re-index, no images. Error / missing → `null` (or the field left out), never throws. Background: docs/dev/games-panel.md#details-view

const path = require('path');
const steamMeta = require('./steam-metadata.js');
const { createHeroicMetadata } = require('./heroic-metadata.js');
const { createGameTdb, indexGameTdbZip } = require('./gametdb-metadata.js');
const { createNlibMetadata } = require('./nlib-metadata.js');
const { createRecompMetadata, recompDetails } = require('./recomp-metadata.js');
const { createRetroarchMetadata } = require('./retroarch-metadata.js');
const { indexRetroarchPlaylist } = require('./retroarch-meta-index.js');
const { createRdbSerialMetadata, indexRdbSerials } = require('./rdb-serial-metadata.js');
const { createPsGameDbMetadata } = require('./ps-gamedb-metadata.js');
const { downloadFileDetailed } = require('../../net.js');
const { GAMETDB_DOWNLOAD_TIMEOUT_MS } = require('../../timings.js');
const { listScreenshots } = require('./local-screenshots.js');
const { retroarchShotDirs } = require('./emulator-screenshots.js');

const GAMETDB_MAX_BYTES = 16 * 1024 * 1024; // the biggest used zip (Wii + GameCube) is ~3 MB

/** The descriptors' `metadata.<kind>` blocks by emulator id. @param {Record<string, any>} sources @param {string} kind */
function metadataOf(sources, kind) {
    return Object.fromEntries(Object.entries(sources || {}).filter(([, d]) => d && d.metadata && d.metadata[kind])
        .map(([id, d]) => [id, d.metadata[kind]]));
}

/**
 * A provider's `get` + the screenshots the emulator saved itself (`locate(params, name)` → its folders, local-screenshots.js); a failed
 * lookup only leaves them out.
 * @param {(params: Record<string, any>, name?: string) => Promise<any>} get
 * @param {(params: Record<string, any>, name?: string) => any} locate
 */
function withLocalScreenshots(get, locate) {
    return async (params, name) => {
        const [meta, shots] = await Promise.all([
            get(params, name),
            Promise.resolve().then(() => locate(params, name)).then(listScreenshots).catch(() => null),
        ]);
        return shots ? { ...(meta || {}), screenshots: shots } : meta;
    };
}

/**
 * @param {Object} deps
 * @param {() => string} deps.defaultSteamRoot
 * @param {() => string} deps.heroicConfigRoot
 * @param {() => string} [deps.retroarchConfigRoot]
 * @param {(url: string, dest: string) => Promise<any>} [deps.download] the shared cover downloader (`lib/net.js` + the miss cache)
 * @param {() => boolean} [deps.allowNetwork] the `coverDownload` switch
 * @param {() => string} [deps.language] the UI language
 * @param {string} [deps.storeCacheDir] the Steam store cache folder
 * @param {string} [deps.coversDir] the cover cache root (`covers/`) — the GameTDB / nlib caches live under it; without it they are off
 * @param {(id: string) => Promise<any[]>} [deps.loadGames] the source loader of lib/games/game-loaders.js (the background refresh's game list)
 * @param {(zipPath: string, ids: string[]) => Promise<any>} [deps.runGameTdbIndex] the GameTDB index job (main: the scan worker)
 * @param {(url: string, dest: string) => Promise<any>} [deps.downloadLarge] the GameTDB zip downloader
 * @param {(lplPath: string, rdbPath: string) => Promise<any>} [deps.runRetroarchMetaIndex] the RetroArch database index job (main: the
 *   scan worker)
 * @param {(rdbPath: string, serials: string[]) => Promise<any>} [deps.runRdbSerialIndex] the PS2 / PSP database index job (main: the
 *   scan worker)
 * @param {Record<string, any>} [deps.emulatorSources] the emulator descriptors (lib/launchers/emulator-sources/) — their `metadata` +
 *   `screenshots` fields
 * @param {(msg: string) => void} [deps.log]
 */
function createGameMetadata({
    defaultSteamRoot, heroicConfigRoot, retroarchConfigRoot = () => '', download = async () => false, emulatorSources = {},
    allowNetwork = () => false, language = () => 'hu', storeCacheDir = '', coversDir = '', loadGames = async () => [],
    runGameTdbIndex = async (zipPath, ids) => indexGameTdbZip(zipPath, ids),
    runRetroarchMetaIndex = async (lplPath, rdbPath) => indexRetroarchPlaylist(lplPath, rdbPath),
    runRdbSerialIndex = async (rdbPath, serials) => indexRdbSerials(rdbPath, serials),
    downloadLarge = (url, dest) => downloadFileDetailed(url, dest, { timeoutMs: GAMETDB_DOWNLOAD_TIMEOUT_MS, maxBytes: GAMETDB_MAX_BYTES }),
    log = () => {},
}) {
    const steamStore = storeCacheDir
        ? steamMeta.createSteamStore({ cacheDir: storeCacheDir, download, allowNetwork, language, log })
        : { get: async () => null, peek: async () => null, prefetch: async () => {} };
    const heroic = createHeroicMetadata({ heroicConfigRoot });
    const gameTdbSources = metadataOf(emulatorSources, 'gametdb');
    const gameTdb = coversDir
        ? createGameTdb({
            sources: gameTdbSources, cacheDir: path.join(coversDir, 'gametdb'), loadRows: loadGames, runIndex: runGameTdbIndex,
            download: downloadLarge, allowNetwork, log,
        })
        : { get: async () => null, refresh: async () => {}, peekRows: async (id, rows) => rows.map(() => null) };
    const nlibSources = metadataOf(emulatorSources, 'nlib');
    const nlib = coversDir
        ? createNlibMetadata({ cacheDir: path.join(coversDir, 'ryujinx-meta'), download, allowNetwork, log })
        : { get: async () => null, prefetch: async () => {}, peek: async () => null };
    const retroarchInfo = coversDir
        ? createRetroarchMetadata({
            cacheDir: path.join(coversDir, 'retroarch-meta'), configRoot: retroarchConfigRoot, runIndex: runRetroarchMetaIndex, log,
        })
        : { get: async () => null, refresh: async () => {}, peek: async () => null };
    const rdbSources = metadataOf(emulatorSources, 'rdb');
    const rdbInfo = coversDir
        ? createRdbSerialMetadata({
            sources: rdbSources, cacheDir: path.join(coversDir, 'rdb-meta'), configRoot: retroarchConfigRoot, loadRows: loadGames,
            runIndex: runRdbSerialIndex, log,
        })
        : { get: async () => null, refresh: async () => {}, peekRows: async (id, rows) => rows.map(() => null) };
    const psGameDbSources = metadataOf(emulatorSources, 'psGameDb');
    const psGameDb = createPsGameDbMetadata({ sources: psGameDbSources });
    const recompSources = metadataOf(emulatorSources, 'recomp');
    const recomp = createRecompMetadata({
        sources: recompSources, cacheDir: coversDir ? path.join(coversDir, 'recomplauncher-meta') : '', download,
        allowNetwork: () => !!coversDir && allowNetwork(),
    });

    async function steam(appid) {
        const root = defaultSteamRoot();
        const [local, shots, store] = await Promise.all([
            steamMeta.readSteamLocalMeta(root, appid),
            steamMeta.findSteamScreenshots(root, appid),
            steamStore.get(appid),
        ]);
        const hero = steamMeta.findSteamHero(root, appid);
        const out = {};
        const description = local.description || (store && store.description) || '';
        const developer = local.developer || (store && store.developer) || '';
        if (description) out.description = description;
        if (developer) out.developer = developer;
        if (store && store.genres && store.genres.length) out.genres = store.genres;
        if (store && store.year) out.year = store.year;
        if (local.achievements) out.achievements = local.achievements;
        if (shots) out.screenshots = shots;
        if (hero) out.hero = hero;
        const logo = hero ? steamMeta.findSteamLogo(root, appid) : null;
        if (logo) out.logo = logo;
        return Object.keys(out).length ? out : null;
    }

    // The registry emulators' metadata `get` by id (their descriptor's `metadata`).
    /** @type {Record<string, (params: Record<string, any>, name?: string) => Promise<any>>} */
    const emulatorMeta = {
        ...Object.fromEntries(Object.keys(gameTdbSources).map((id) => [id, (p) => gameTdb.get(id, p)])),
        ...Object.fromEntries(Object.entries(nlibSources).map(([id, src]) => [id, (p) => nlib.get(src.titleId(p))])),
        ...Object.fromEntries(Object.keys(recompSources).map((id) => [id, (p) => recomp.get(id, p)])),
        ...Object.fromEntries(Object.keys(rdbSources).map((id) => [id, (p) => rdbInfo.get(id, p)])),
        ...Object.fromEntries(Object.keys(psGameDbSources).map((id) => [id, (p) => psGameDb.get(id, p)])),
    };
    const noMeta = async () => null;

    // kind → `{ get(params, name) }`. The registry emulators come from their descriptor's `metadata` + `screenshots`.
    /** @type {Record<string, { get: (params: Record<string, any>, name?: string) => Promise<any> }>} */
    const providers = {
        steam: { get: (p) => (/^\d+$/.test(String(p.appid)) ? steam(String(p.appid)) : null) },
        heroic: { get: (p) => heroic.get(p) },
        retroarch: {
            get: withLocalScreenshots(async (p, name) => (typeof p.system === 'string' ? retroarchInfo.get(p.system, name) : null),
                (p) => retroarchShotDirs(retroarchConfigRoot(), p.path)),
        },
        ...Object.fromEntries(Object.entries(emulatorSources || {}).filter(([id, d]) => d && (emulatorMeta[id] || d.screenshots))
            .map(([id, d]) => [id, {
                get: d.screenshots ? withLocalScreenshots(emulatorMeta[id] || noMeta, d.screenshots) : emulatorMeta[id],
            }])),
    };

    /**
     * @param {string} kind the `kind` of the details view's entry
     * @param {Record<string, any>} params
     * @param {string} [name] the entry's display name (RetroArch: the playlist label of the snap)
     * @returns {Promise<Record<string, any> | null>}
     */
    async function get(kind, params, name) {
        const provider = Object.hasOwn(providers, kind) ? providers[kind] : null;
        if (!provider || !params) return null;
        try {
            return await provider.get(params, name);
        } catch (err) {
            log(`Game metadata (${kind}) error: ${err.message}`);
        }
        return null;
    }

    const rowsOf = async (id) => {
        const rows = await loadGames(id).catch(() => []);
        return Array.isArray(rows) ? rows.filter(Boolean) : [];
    };

    /**
     * The background step after the startup warmup: the RetroArch database indexes (its playlists + the PS2 / PSP serials — local
     * files), the GameTDB indexes (+ the database downloads with the switch on), the Ryujinx games' nlib JSON and the installed Steam
     * games' store data (both with the switch on). Never throws.
     */
    async function refreshGameMetadata() {
        try {
            await retroarchInfo.refresh();
            await rdbInfo.refresh();
            await gameTdb.refresh();
            for (const [id, src] of Object.entries(nlibSources)) await nlib.prefetch((await rowsOf(id)).map((r) => src.rowTitleId(r)));
            await steamStore.prefetch((await rowsOf('steam')).map((r) => r.appid));
        } catch (err) {
            log(`Game metadata refresh error: ${err.message}`);
        }
    }

    // The Games panel filter's facts per provider, from the caches above only. `emulator(id, rows)` → one `{ genres?, players? } | null`
    // per row (same order), by the descriptor's `metadata` kind.
    const facts = {
        /** @param {unknown} appid */
        steam: (appid) => (/^\d+$/.test(String(appid)) ? steamStore.peek(String(appid)) : Promise.resolve(null)),
        /** @param {Record<string, any>} params `{ appName, runner }` */
        heroic: (params) => heroic.facts(params),
        /** @param {string} system */
        retroarch: (system) => retroarchInfo.peek(system),
        /** @param {string} id @param {any[]} rows @returns {Promise<any[]>} */
        emulator: async (id, rows) => {
            if (gameTdbSources[id]) return gameTdb.peekRows(id, rows);
            if (rdbSources[id]) return rdbInfo.peekRows(id, rows);
            if (psGameDbSources[id]) return psGameDb.peekRows(id, rows);
            if (nlibSources[id]) return Promise.all(rows.map((r) => nlib.peek(nlibSources[id].rowTitleId(r))));
            if (recompSources[id]) {
                const entryOf = (r) => { try { return recompSources[id].entry(r); } catch { return null; } };
                return rows.map((r) => { const e = entryOf(r); return e ? recompDetails(e.facts) : null; });
            }
            return rows.map(() => null);
        },
    };

    return { get, refreshGameMetadata, facts };
}

module.exports = { createGameMetadata, metadataOf };
