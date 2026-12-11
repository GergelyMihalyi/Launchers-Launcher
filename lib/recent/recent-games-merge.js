// @ts-check
'use strict';

// Merges the "recently played" list of Lutris (an async CLI source) with the synchronous `globalRecentGames()` of `usage.js` + resolves
// the active (native/flatpak) config root of RPCS3. The Lutris CLI call takes ~0.6-0.7 s — it does not fit the SYNC API of
// `lib/recent/usage.js`, so this module gets the `usage` object (the result of `createUsage()`) via DI instead of extending `usage.js`.
// No `BrowserWindow` reference.

/**
 * @param {Object} deps
 * @param {() => import('../types.js').Launcher[]} deps.getLaunchers the fresh value of the `launchers` array mutated in `main.js`
 * @param {Object} deps.lutrisLibrary
 * @param {Object} deps.rpcs3Library
 * @param {{ globalRecentGames: (max: number) => any[] }} deps.usage the result of `createUsage()`
 * @param {(lists: any[][], max?: number) => any[]} deps.mergeRecentGameLists
 * @param {import('../types.js').Logger} deps.log
 */
function createRecentGamesMerge({ getLaunchers, lutrisLibrary, rpcs3Library, usage, mergeRecentGameLists, log }) {
    // Returns the added `lutris` launcher object (`null` if not added — `lutrisLibrary` then runs nothing).
    function lutrisLauncherEntry() {
        return getLaunchers().find((l) => l.id === 'lutris') || null;
    }

    // RPCS3's config root by the added launcher's `cmd` (native AppImage OR flatpak): flatpak → the usual `flatpakConfigRoot`; otherwise
    // (native, OR not added — native fallback, as in `rpcs3LaunchSpec`) → `~/.config/rpcs3`.
    function activeRpcs3ConfigRoot() {
        const entry = getLaunchers().find((l) => l.id === 'rpcs3');
        return (entry && entry.cmd === 'flatpak') ? rpcs3Library.rpcs3FlatpakConfigRoot() : rpcs3Library.rpcs3ConfigRoot();
    }

    // A failed Lutris query (a timeout, a crash — not cached, so the next call asks again) leaves only Lutris out of the list.
    async function lutrisRecentGames(max) {
        try {
            const games = await lutrisLibrary.findInstalledGamesCached(lutrisLauncherEntry());
            return lutrisLibrary.findRecentlyPlayed(games, max);
        } catch (err) {
            log(`Lutris recently played error: ${err && err.message ? err.message : err}`);
            return [];
        }
    }

    // Merges `usage.globalRecentGames()` (steam/retroarch/pcsx2/rpcs3/ppsspp/duckstation derived + EVERY stored recentGames source) with the
    // async Lutris list — called by the `get-continue-games` handler with its `max`.
    async function combinedRecentGames(max) {
        const lutrisRecent = await lutrisRecentGames(max);
        return mergeRecentGameLists([usage.globalRecentGames(max), lutrisRecent], max);
    }

    return {
        lutrisLauncherEntry, activeRpcs3ConfigRoot, lutrisRecentGames,
        combinedRecentGames,
    };
}

module.exports = { createRecentGamesMerge };
