// @ts-check
'use strict';

// Builds the game information services of the details view and the Games panel filter from the shared source loaders: the native
// playtime table (`NATIVE_PLAY`: each emulator's / client's OWN bookkeeping), the metadata providers (lib/games/metadata/, their heavy
// indexes in the scan worker), the details (lib/games/game-details.js) and the filter facets (lib/games/facets/). The channels around
// them: lib/ipc/game-details-ipc.js. Background: docs/dev/games-panel.md

const path = require('path');
const { createGameDetails } = require('./game-details.js');
const { createGameMetadata } = require('./metadata/game-metadata.js');
const { createGameFacets } = require('./facets/game-facets.js');
const { dataHome } = require('../xdg.js');
const { readRetroarchPlaytime } = require('../launchers/retroarch-runtime-log.js');

/**
 * Wraps a worker-scan TTL cache as a one-off job: its cache is dropped (before the job, or right after it starts), so neither a stale
 * result nor a large answer stays in it — the same paths are reread with changed files.
 * @param {any} cache a worker-scan TTL cache (`(...args) => Promise`, `.invalidate()`)
 * @param {'before'|'after'} when
 */
function freshWorkerJob(cache, when) {
    return (/** @type {any[]} */ ...args) => {
        if (when === 'before') cache.invalidate();
        const job = cache(...args);
        if (when === 'after') cache.invalidate();
        return job;
    };
}

/**
 * @param {Object} deps
 * @param {{ get: (key: string, fallback?: any) => any }} deps.config
 * @param {(msg: string) => void} deps.log
 * @param {Record<string, any>} deps.emulatorSources descriptor of the registry emulators (`nativePlay`, `metadata`, `platform`)
 * @param {(id: string) => Promise<any[]>} deps.loadGames the source loader of lib/games/game-loaders.js (`GAME_LOADERS[id].load()`, always a Promise)
 * @param {() => string} deps.defaultSteamRoot
 * @param {() => string} deps.heroicConfigRoot
 * @param {() => string} [deps.retroarchConfigRoot]
 * @param {{ getCoverDownload?: () => boolean, getLanguage?: () => string }|null} [deps.prefs] the network switch + the language
 * @param {(url: string, dest: string) => Promise<any>} [deps.downloadFile] the shared downloader (Steam store API, RetroArch snaps)
 * @param {Record<string, any>|null} [deps.workerScans] the worker-scan TTL caches (`gametdb`, `retroarchMeta`, `rdbSerialMeta`)
 */
function createGameInfoService(deps) {
    const { config, log, emulatorSources, loadGames, prefs = null, workerScans = null } = deps;
    const retroarchRoot = deps.retroarchConfigRoot || (() => '');
    const coverDownloadOn = () => !!(prefs && prefs.getCoverDownload && prefs.getCoverDownload());

    // The emulator's / client's OWN playtime bookkeeping per kind. `playtime.dat`/`[PlayTime]`/`persistent_settings.dat`/RetroArch's
    // `.lrtl` runtime logs are small text files (read per details open); Steam/Lutris come from the TTL-cached list.
    const NATIVE_PLAY = {
        // the emulators' OWN bookkeeping from the descriptor (PCSX2/DuckStation `playtime.dat`, PPSSPP `[PlayTime]`, RPCS3
        // `persistent_settings.dat`)
        ...Object.fromEntries(Object.entries(emulatorSources)
            .filter(([, src]) => src.nativePlay).map(([id, src]) => [id, src.nativePlay])),
        steam: async (/** @type {any} */ p) => {
            const g = (await loadGames('steam')).find((x) => String(x.appid) === String(p.appid));
            return g && g.lastPlayed ? { playtimeMs: null, lastPlayedAt: g.lastPlayed * 1000, label: 'Steam' } : null;
        },
        lutris: async (/** @type {any} */ p) => {
            const g = (await loadGames('lutris')).find((x) => String(x.id) === String(p.id));
            return g && g.lastLaunchedAt ? { playtimeMs: null, lastPlayedAt: g.lastLaunchedAt, label: 'Lutris' } : null;
        },
        // the launcher's own counter is shared by every ROM (`retroarch-game`) — RetroArch's runtime logs are per ROM
        retroarch: (/** @type {any} */ p) => readRetroarchPlaytime(retroarchRoot(), p.path),
    };

    // Network (the Steam store API, the RetroArch snaps, GameTDB, nlib) only with the `coverDownload` switch; the answers are disk-cached
    // next to the covers (so "Clear cache" drops them too) — like the RetroArch database index (local files, no switch).
    const coversDir = path.join(dataHome(), 'launchers-launcher', 'covers');
    const metadata = createGameMetadata({
        defaultSteamRoot: deps.defaultSteamRoot, heroicConfigRoot: deps.heroicConfigRoot,
        retroarchConfigRoot: retroarchRoot,
        download: deps.downloadFile || (async () => false),
        allowNetwork: coverDownloadOn,
        language: () => (prefs && prefs.getLanguage ? prefs.getLanguage() : 'hu'),
        storeCacheDir: path.join(coversDir, 'steam-store'),
        coversDir, loadGames, emulatorSources,
        // In the scan worker: the ~10 MB GameTDB XML (a re-downloaded zip has the same path → its cache is dropped first), one RetroArch
        // playlist × its `.rdb` (the NES one ~30 000 rows) and the PS2 / PSP database × the machine's serials (PCSX2, PPSSPP) — their
        // caches dropped right after the job starts.
        ...(workerScans && workerScans.gametdb ? { runGameTdbIndex: freshWorkerJob(workerScans.gametdb, 'before') } : {}),
        ...(workerScans && workerScans.retroarchMeta ? { runRetroarchMetaIndex: freshWorkerJob(workerScans.retroarchMeta, 'after') } : {}),
        ...(workerScans && workerScans.rdbSerialMeta ? { runRdbSerialIndex: freshWorkerJob(workerScans.rdbSerialMeta, 'after') } : {}),
        log,
    });
    const details = createGameDetails({
        config, nativePlay: NATIVE_PLAY, log, metadata: (kind, params, name) => metadata.get(kind, params, name),
        coversRoot: coversDir, coverDownloadOn,
    });
    // The Games panel filter: platform / genres / players / played of every game — caches only.
    const facets = createGameFacets({
        loadGames, facts: metadata.facts, emulatorSources, heroicConfigRoot: deps.heroicConfigRoot, retroarchConfigRoot: retroarchRoot, log,
    });
    return { metadata, details, facets };
}

module.exports = { createGameInfoService, freshWorkerJob };
