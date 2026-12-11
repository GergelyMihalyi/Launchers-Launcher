// @ts-check
'use strict';

// The Games panel IPC. `createGamesHandlers(deps)` = the handler bodies (for tests), `registerGamesIpc({ ipcMain, … })` =
// the same + channel registration. The sources themselves come from `gameLoaders` (lib/games/game-loaders.js — `GAME_LOADERS`, the
// SINGLE source table, + the warmup); the list bodies of RetroArch (lib/games/retroarch-lists.js) and of the registry emulators
// (lib/games/emulator-lists.js) read the same table. Background: docs/dev/games-panel.md#data-flow-and-the-single-source-table

const { combineGamesList } = require('../games/games-list.js');
const gamesCache = require('../games/games-cache.js');
const { applyCoverOverrides } = require('../launchers/shared/cover-override.js');
const { createRetroarchLists } = require('../games/retroarch-lists.js');
const { createEmulatorLists } = require('../games/emulator-lists.js');
const { requireDeps } = require('./require-deps.js');

// Manual cover override (lib/launchers/shared/cover-override.js): the (source, id) pair of the `list-games`
// rows — Heroic's 3 stores share one `heroic/` folder.
function storeRowOverrideTarget(row) {
    if (row.source === 'steam') return { source: 'steam', id: row.appid };
    if (row.source === 'lutris') return { source: 'lutris', id: row.lutrisId };
    return { source: 'heroic', id: row.appName };
}
// The most ids one lazy cover request may ask for (RetroArch and the network-cover emulators alike). Background: docs/dev/games-panel.md#covers
const COVER_FETCH_MAX_IDS = 60;

/**
 * @param {Object} deps
 * @param {ReturnType<typeof import('../games/game-loaders.js').createGameLoaders>} deps.gameLoaders the source table + warmup
 * @param {Object} deps.config
 * @param {(msg: string) => void} deps.log
 * @param {Object} deps.prefs
 * @param {(url: string, dest: string) => Promise<boolean>} deps.downloadFile
 * @param {(label: string, fn: () => Promise<any>) => Promise<{ok: boolean, items: any[]}>} deps.safeList
 * @param {Object} deps.findRetroarchGamesForSystem
 * @param {Function} deps.ensureRetroarchThumbnails
 * @param {() => string} deps.retroarchConfigRoot
 * @param {Record<string, any>} deps.emulatorSources main-side descriptor of the registry emulators
 *   (lib/launchers/emulator-sources/ — ensureCovers / library)
 * @param {{ clear: () => void } | null} [deps.coverMisses] the negative cover cache (cleared by "Clear cache",
 *   lib/launchers/shared/cover-miss-cache.js)
 * @param {(() => void) | null} [deps.invalidateDerivedRecent] clears the derived "recently played" cache
 *   after a cache wipe (lib/recent/usage.js)
 */
function createGamesHandlers(deps) {
    const {
        gameLoaders, config, log, prefs, downloadFile, safeList,
        findRetroarchGamesForSystem, ensureRetroarchThumbnails, retroarchConfigRoot, emulatorSources,
        coverMisses = null, invalidateDerivedRecent = null,
    } = deps;
    requireDeps(deps, ['gameLoaders', 'config', 'log', 'prefs', 'downloadFile', 'safeList', 'findRetroarchGamesForSystem',
        'ensureRetroarchThumbnails', 'retroarchConfigRoot', 'emulatorSources'], 'createGamesHandlers');
    const { loaders } = gameLoaders;

    function listGames() {
        return safeList('Games list error', async () => {
            const steamGames = loaders.steam.load();
            const heroicGames = loaders.heroic.load();
            const lutrisGames = await loaders.lutris.load();
            return applyCoverOverrides(combineGamesList(steamGames, heroicGames, lutrisGames), storeRowOverrideTarget);
        });
    }

    // The RetroArch lists (summary / one system / the full set / lazy covers) + the duplicate collapse: lib/games/retroarch-lists.js.
    const retroLists = createRetroarchLists({
        config, prefs, log, safeList, downloadFile,
        loadSystems: () => loaders.retroSystems.load(),
        loadAll: () => loaders.retroAll.load(),
        findGamesForSystem: findRetroarchGamesForSystem, retroarchConfigRoot, ensureRetroarchThumbnails,
        maxCoverIds: COVER_FETCH_MAX_IDS,
    });

    // The registry emulators' root lists + lazy network covers (`source`-whitelisted): lib/games/emulator-lists.js.
    const { listEmulatorGames, ensureEmulatorCovers } = createEmulatorLists({
        loaders, emulatorSources, safeList, prefs, downloadFile, log, maxCoverIds: COVER_FETCH_MAX_IDS,
    });

    // --- Custom ROM-folder sources ---

    // The Games panel's `custom-game` rows (flat list, `launcherId` per row). The manual cover override source is
    // `custom` (the row `id` is a path hash salted with the launcher).
    function listCustomGames() {
        return safeList('Custom games list error', async () => applyCoverOverrides(
            await loaders.custom.load(), (g) => ({ source: 'custom', id: g.id }),
        ));
    }

    // Settings → System → "Clear cache".
    // `{ ok, items: [{ id, bytes, files }] }` — the `safeList` wrapper pattern.
    function getGamesCacheInfo() {
        return safeList('Cache size error', () => gamesCache.measureGamesCache());
    }

    // Delete → the negative cover cache + the derived "recently played" cache are cleared too, then a full rescan
    // in the background (the panel's "Refresh" path) — the response does NOT wait for it (melonDS cold on NFS can
    // take 13 s).
    async function clearGamesCache() {
        const res = await gamesCache.clearGamesCache();
        if (!res.ok) {
            log(`Cache clear error: ${res.error}`);
            return res;
        }
        if (coverMisses) coverMisses.clear();
        if (invalidateDerivedRecent) invalidateDerivedRecent();
        log(`Cache cleared (${Math.round(res.freedBytes / 1024)} KB)`);
        gameLoaders.refreshGames().catch((err) => log(`[warmup] cache-clear: ${err.message}`));
        return res;
    }

    return {
        getGamesCacheInfo,
        clearGamesCache,
        listGames,
        ...retroLists,
        listEmulatorGames,
        ensureEmulatorCovers,
        listCustomGames,
    };
}

/**
 * The Games panel channels (lists, lazy covers, warmup/refresh, cache). Besides the deps of
 * `createGamesHandlers`: `usage` (clearing the derived recent) + `pushLauncherState` (refreshing the bars
 * after a manual "Refresh"). Favorites / Continue / stats live in lib/ipc/recent-ipc.js, the details in lib/ipc/game-details-ipc.js, the
 * source settings + folder browser in lib/ipc/game-sources-ipc.js.
 * @param {Parameters<typeof createGamesHandlers>[0] & {
 *   ipcMain: import('../types.js').IpcMainLike,
 *   usage: { invalidateDerivedRecent: (id?: string|null) => void },
 *   pushLauncherState: () => void }} deps
 * @returns {ReturnType<typeof createGamesHandlers>}
 */
function registerGamesIpc(deps) {
    const { ipcMain, usage, pushLauncherState, gameLoaders } = deps;
    requireDeps(deps, ['ipcMain', 'usage', 'pushLauncherState'], 'registerGamesIpc');
    const h = createGamesHandlers(deps);

    ipcMain.handle('get-games-warmup-state', () => gameLoaders.getGamesWarmupState());
    // The manual "Refresh": rescan every source, then clear the derived "recently played" cache so the
    // recently played strips show fresh data too.
    ipcMain.handle('refresh-games', async () => {
        const res = await gameLoaders.refreshGames();
        usage.invalidateDerivedRecent();
        pushLauncherState();
        return res;
    });
    ipcMain.handle('list-games', () => h.listGames());
    ipcMain.handle('get-games-cache-info', () => h.getGamesCacheInfo());
    ipcMain.handle('clear-games-cache', () => h.clearGamesCache());
    ipcMain.handle('list-retroarch-systems', () => h.listRetroarchSystems());
    ipcMain.handle('list-retroarch-games', (event, system) => h.listRetroarchGames(system));
    ipcMain.handle('list-retroarch-all-games', () => h.listRetroarchAllGames());
    ipcMain.handle('ensure-retroarch-game-covers', (event, payload) => h.ensureRetroarchGameCovers(payload));
    // SHARED list + lazy cover IPC of the registry emulators: { source }.
    ipcMain.handle('list-emulator-games', (event, payload) => h.listEmulatorGames(payload));
    ipcMain.handle('ensure-emulator-covers', (event, payload) => h.ensureEmulatorCovers(payload));
    // Games of the custom ROM-folder sources (their settings: game-sources-ipc).
    ipcMain.handle('list-custom-games', () => h.listCustomGames());
    return h;
}

module.exports = { createGamesHandlers, registerGamesIpc };
