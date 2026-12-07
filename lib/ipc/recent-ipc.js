// @ts-check
'use strict';

// IPC of "recently played" / favorites / playtime. Channels: `get-continue-games` (the sidebar's Games strip), `get-favorite-games` /
// `toggle-favorite-game` / `set-favorite-order` (pinned favorites + their manual order), `get-usage-stats` (playtime stats),
// `get-games-sort-stats` + `note-games-seen` (the Games panel's sort data and its "NEW" badge), and the per-game launch options
// (`get-game-launch-option` / `set-game-launch-option`). The details view, its metadata and the manual cover / background:
// lib/ipc/game-details-ipc.js. Background: docs/dev/games-panel.md

const { buildUsageStats, buildGamesSortStats } = require('../recent/usage-stats.js');
const { applyCoverOverridesToEntries } = require('../launchers/shared/cover-override.js');
const { requireDeps } = require('./require-deps.js');
const { createGamesFirstSeen } = require('../recent/games-first-seen.js');
const { arrayOf, str } = require('../validate.js');

// Maximum item count of the home screen's Continue bar (the bar is full-width under the header).
const CONTINUE_BAR_MAX = 8;

/**
 * @param {Object} deps
 * @param {Object} deps.config
 * @param {(msg: string) => void} deps.log
 * @param {{ combinedRecentGames: (n: number) => Promise<any[]> }} deps.recentGamesMerge
 * @param {{ getFavoriteGames: () => any[], toggleFavoriteGame: (entry: any) => { list: any[] },
 *   setFavoriteOrder: (keys: any) => { ok: boolean, list: any[] } }} deps.usage
 * @param {{ withResolvedAllCovers: (list: any[]) => any[], ensureAllFavoriteCovers: (list: any[]) => void }} deps.recentCovers
 * @param {() => any[]} deps.getActiveLaunchers the ordered launcher list (stats)
 * @param {{ getGameLaunchOption: (key: string) => string, setGameLaunchOption: (key: string, text: string) => Object }} [deps.prefs]
 *   the per-game launch options
 * @param {Object} deps.findInstalledSteamGames
 * @param {() => string} deps.defaultSteamRoot
 * @param {Object} deps.findInstalledHeroicGames
 * @param {() => string} deps.heroicConfigRoot
 */
function createRecentHandlers(deps) {
    const {
        config, log, recentGamesMerge, usage, recentCovers, getActiveLaunchers, prefs = null,
    } = deps;
    requireDeps(deps, [
        'config', 'log', 'recentGamesMerge', 'usage', 'recentCovers', 'getActiveLaunchers', 'findInstalledSteamGames', 'defaultSteamRoot',
        'findInstalledHeroicGames', 'heroicConfigRoot',
    ], 'createRecentHandlers');

    // The recently played games of every source combined (the sidebar's Games strip).
    async function getContinueGames() {
        return applyCoverOverridesToEntries(await recentGamesMerge.combinedRecentGames(CONTINUE_BAR_MAX));
    }

    // Favorite covers: resolve + manual override, missing ones downloaded fire-and-forget.
    function favoritesWithCovers(list) {
        const out = applyCoverOverridesToEntries(recentCovers.withResolvedAllCovers(list));
        recentCovers.ensureAllFavoriteCovers(out);
        return out;
    }

    // Pinned favorites — the toggle returns the new state.
    function getFavoriteGames() {
        return favoritesWithCovers(usage.getFavoriteGames());
    }

    function toggleFavoriteGame(entry) {
        const res = usage.toggleFavoriteGame(entry);
        return { ...res, list: favoritesWithCovers(res.list) };
    }

    // The manual order (the sidebar Favorites strip's move) — `{ ok, list }`, the list with covers like above.
    function setFavoriteOrder(keys) {
        const res = usage.setFavoriteOrder(keys);
        return { ...res, list: favoritesWithCovers(res.list) };
    }

    // Playtime stats.
    function getUsageStats() {
        return buildUsageStats({
            config, launchers: getActiveLaunchers(), log,
            findSteamGames: deps.findInstalledSteamGames, defaultSteamRoot: deps.defaultSteamRoot,
            findHeroicGames: deps.findInstalledHeroicGames, heroicConfigRoot: deps.heroicConfigRoot,
        });
    }

    // "NEW" badge: the panel sends the keys of the non-RetroArch rows; main records the "first seen" time and
    // returns the keys that appeared in the last 7 days and were not launched yet.
    const firstSeen = createGamesFirstSeen(config);
    function noteGamesSeen(keys) {
        try {
            const list = arrayOf(keys, (k) => str(k, 600), 6000);
            return { ok: true, newKeys: firstSeen.noteSeen(list, config.get('usage', {})).newKeys };
        } catch (err) {
            log(`New-games bookkeeping error: ${err.message}`);
            return { ok: false, newKeys: [] };
        }
    }

    // For the Games panel sort: last launch + accumulated playtime per game from the `usage` key (the key = the
    // game row's favorite key). Only non-empty entries.
    function getGamesSortStats() {
        try {
            return { ok: true, items: buildGamesSortStats(config.get('usage', {}), firstSeen.read()) };
        } catch (err) {
            log(`Sort statistics error: ${err.message}`);
            return { ok: false, items: {} };
        }
    }

    // Per-game launch options (lib/launch/launch-options.js): `key` = the game key (the renderer's `gameOptionsKey`);
    // `set` rejects unparseable text (`{ ok: false, error }`), empty text deletes.
    function getGameLaunchOption(key) {
        return { ok: !!prefs, text: prefs ? prefs.getGameLaunchOption(key) : '' };
    }

    function setGameLaunchOption(payload) {
        if (!payload || typeof payload !== 'object') return { ok: false, error: 'invalid' };
        try {
            if (!prefs) return { ok: false, error: 'unavailable' };
            return prefs.setGameLaunchOption(payload.key, payload.text);
        } catch (err) {
            log(`Launch option save error: ${err.message}`);
            return { ok: false, error: 'save-failed' };
        }
    }

    return {
        getContinueGames, getFavoriteGames, toggleFavoriteGame, setFavoriteOrder, getUsageStats, getGamesSortStats,
        getGameLaunchOption, setGameLaunchOption, noteGamesSeen,
    };
}

/**
 * @param {Parameters<typeof createRecentHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerRecentIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerRecentIpc');
    const h = createRecentHandlers(deps);
    ipcMain.handle('get-continue-games', () => h.getContinueGames());
    ipcMain.handle('get-favorite-games', () => h.getFavoriteGames());
    ipcMain.handle('toggle-favorite-game', (event, entry) => h.toggleFavoriteGame(entry));
    ipcMain.handle('set-favorite-order', (event, keys) => h.setFavoriteOrder(keys));
    ipcMain.handle('get-usage-stats', () => h.getUsageStats());
    ipcMain.handle('get-games-sort-stats', () => h.getGamesSortStats());
    ipcMain.handle('get-game-launch-option', (event, key) => h.getGameLaunchOption(key));
    ipcMain.handle('set-game-launch-option', (event, payload) => h.setGameLaunchOption(payload));
    ipcMain.handle('note-games-seen', (event, keys) => h.noteGamesSeen(keys));
    return h;
}

module.exports = { createRecentHandlers, registerRecentIpc };
