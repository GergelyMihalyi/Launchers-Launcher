// @ts-check
'use strict';

// Builds the game-data layer in one place — the worker scans, the emulator descriptors, the usage / recently-played bookkeeping and the
// cover downloads — and wires its circular dependencies (lazy getters that only run after `app.whenReady()`). `main.js` (section 3)
// calls it once and hands the parts to the IPC registrations. Background: docs/dev/architecture.md#mainjs-the-composition-root

const path = require('path');
const { DERIVED_RECENT_REFRESH_DELAY_MS } = require('../timings.js');
const { dataHome } = require('../xdg.js');
const { downloadFileDetailed } = require('../net.js');
const { requireDeps } = require('../ipc/require-deps.js');
const { findRecentlyPlayed: findSteamRecentlyPlayed, defaultSteamRoot, findInstalledGamesCached: findInstalledSteamGames } =
    require('../launchers/steam-library.js');
const lutrisLibrary = require('../launchers/lutris-library.js');
const { ensureRecentThumbnails, resolveRetroarchThumbnail, retroarchConfigRoot } = require('../launchers/retroarch-library.js');
const { findRecentlyPlayed: findRetroarchRecentlyPlayed } = require('../launchers/retroarch-recent.js');
const { createEmulatorSources } = require('../launchers/emulator-sources/emulator-sources.js');
const { createCoverMissCache } = require('../launchers/shared/cover-miss-cache.js');
const { createLibretroThumbIndex } = require('../launchers/shared/libretro-thumb-index.js');
const { SCAN_SOURCES } = require('../scan/scan-sources.js');
const { createScanLanes } = require('../scan/scan-lanes.js');
const { defaultScanCacheDir } = require('../scan/scan-meta-cache.js');
const { createTtlCache, GAMES_CACHE_TTL_MS } = require('../ttl-cache.js');
const { createUsage, mergeRecentGameLists } = require('../recent/usage.js');
const { MAX_RECENT } = require('../recent/recent-games.js');
const { createRecentCovers } = require('../recent/recent-covers.js');
const { createRecentGamesMerge } = require('../recent/recent-games-merge.js');

/**
 * @param {Object} deps
 * @param {any} deps.config the config store
 * @param {import('../types.js').Logger} deps.log
 * @param {any} deps.prefs lib/prefs.js
 * @param {(channel: string, payload?: unknown) => void} deps.sendToRenderer
 * @param {() => any[]} deps.getLaunchers the active launchers (`launcherState.list`)
 * @param {() => any} deps.launchersPayload the `running-changed` payload (called only after ready)
 * @param {() => void} deps.onDerivedChanged a background-derived "recently played" source changed (→ push the launcher state)
 */
function createGameDataServices(deps) {
    requireDeps(deps, ['config', 'log', 'prefs', 'sendToRenderer', 'getLaunchers', 'launchersPayload', 'onDerivedChanged'],
        'createGameDataServices');
    const { config, log, prefs, sendToRenderer, getLaunchers, launchersPayload, onDerivedChanged } = deps;

    // The HEAVY library scans run in scan child processes, in two lanes (ROM-folder walkers | local files: lib/scan/scan-lanes.js); one
    // TTL cache per source from `SCAN_SOURCES` (a new heavy source = 1 row there). The per-file metadata cache is persisted.
    const scanPool = createScanLanes({ log, persistDir: defaultScanCacheDir() });
    const workerScans = Object.fromEntries(Object.keys(SCAN_SOURCES).map((key) => [
        key, createTtlCache((...args) => scanPool.scan(key, args), GAMES_CACHE_TTL_MS),
    ]));

    // The emulator descriptor. The RPCS3 root and the quick-launch cover fetcher are a CIRCULAR dependency
    // (`recentGamesMerge`/`recentCovers` get the descriptor themselves) — hence lazy getters; they only run after ready.
    const emulatorSources = createEmulatorSources({
        config, workerScans,
        activeRpcs3ConfigRoot: () => recentGamesMerge.activeRpcs3ConfigRoot(),
        coverFetcher: (kind) => recentCovers.RECENT_COVER_FETCHERS[kind],
    });

    // `usage` (favorite badge) + `recentGames` (quick-launch bar) bookkeeping + decorating the launcher
    // payload. Derived sources built on a full library scan refresh in the background and "pop in"
    // with a `running-changed` push.
    const usage = createUsage({
        config,
        log: (msg) => log(msg),
        fetchSteamRecent: () => findSteamRecentlyPlayed(defaultSteamRoot(), MAX_RECENT),
        fetchRetroarchRecent: () => {
            const list = findRetroarchRecentlyPlayed(retroarchConfigRoot(), MAX_RECENT);
            recentCovers.RECENT_COVER_FETCHERS.retroarch(list); // the missing covers, fire-and-forget
            return list;
        },
        emulatorFetchers: Object.fromEntries(Object.entries(emulatorSources)
            .filter(([, src]) => src.recent).map(([id, src]) => [id, src.recent.fetch])),
        backgroundSources: Object.keys(emulatorSources).filter((id) => emulatorSources[id].recent && emulatorSources[id].recent.background),
        refreshDelayMs: DERIVED_RECENT_REFRESH_DELAY_MS,
        onDerivedChanged,
    });

    // SHARED entry point of network cover downloads: a 404/410 cover is not requested again for 7 days.
    const coverMisses = createCoverMissCache({
        file: path.join(dataHome(), 'launchers-launcher', 'cover-misses.json'),
        download: (url, dest) => downloadFileDetailed(url, dest),
        log,
    });
    const coverDownload = (url, dest) => coverMisses.download(url, dest);
    // The libretro-thumbnails boxart listing per system → a RetroArch game's picture by its real name (label / ROM file / short name).
    const thumbIndex = createLibretroThumbIndex({ download: downloadFileDetailed, log });
    const ensureRetroarchThumbnails = (root, list, opts) => ensureRecentThumbnails(root, list, { ...opts, thumbIndex });

    const recentCovers = createRecentCovers({
        config, log, sendToRenderer, prefs, downloadFile: coverDownload, launchersPayload,
        invalidateDerivedRecent: (id) => usage.invalidateDerivedRecent(id),
        retroarchConfigRoot, resolveRetroarchThumbnail, ensureRetroarchThumbnails,
        emulatorSources, findInstalledSteamGames,
    });

    const recentGamesMerge = createRecentGamesMerge({
        getLaunchers, lutrisLibrary, rpcs3Library: emulatorSources.rpcs3.library, usage, mergeRecentGameLists, log,
    });

    return { scanPool, workerScans, emulatorSources, usage, coverMisses, coverDownload, thumbIndex, ensureRetroarchThumbnails, recentCovers,
        recentGamesMerge };
}

module.exports = { createGameDataServices };
