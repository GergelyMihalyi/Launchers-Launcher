// @ts-check
'use strict';

// The read-time "recently played" lists (Steam, RetroArch, the registry's `derivedRecent` / `nativeRecent` emulators — derived from
// their OWN data, not booked at launch): one TTL cache entry per source, the expensive ones refreshed in the background
// (stale-while-revalidate), invalidated by a `spawnGame()` appId after a session. Composed into lib/recent/usage.js `createUsage`.

const { DERIVED_RECENT_IDS, NATIVE_RECENT_IDS } = require('../../shared/launcher-registry.js');
const { launcherIdOfAppId } = require('../../shared/game-key.js');

// The "recently played" launchers whose source is derived from their own data at READ time (no launch-time bookkeeping):
// Steam/RetroArch + the registry's `derivedRecent` emulators (PCSX2, RPCS3, PPSSPP, DuckStation — from their own playtime files).
const DERIVED_RECENT_LAUNCHER_IDS = new Set(DERIVED_RECENT_IDS);
// EVERY source with a read-time list (the TTL cache, the fetchers, the invalidation): the derived ones + the registry's `nativeRecent`
// emulators (Ryujinx, Cemu) — whose launch-time `recentGames` list is kept AND merged with their own bookkeeping.
const READ_TIME_RECENT_IDS = new Set([...DERIVED_RECENT_IDS, ...NATIVE_RECENT_IDS]);

// By the `spawnGame()` appId convention: launching a static launcher card is the launcherId itself (`'pcsx2'`), a game-level launch is
// `<launcherId>-game-<id>` (`'pcsx2-game-42'`), and RetroArch uses a shared `'retroarch-game'` literal (no ROM-level appId). Unknown/
// appId without a read-time list (e.g. Heroic/Dolphin/custom launcher) -> `null`. Module-level (not part of the factory) —
// lib/recent/session-refresh.js calls it too, to invalidate the module caches of its own `findInstalledGamesCached()` for the RIGHT
// launcher.
function derivedSourceForAppId(appId) {
    const id = launcherIdOfAppId(appId);
    return id && READ_TIME_RECENT_IDS.has(id) ? id : null;
}

// TTL of the steam/retroarch derived "recently played" cache: `get-continue-games` asks for it on every Games-strip refresh,
// it must not read the filesystem on every tick. On return from a game the caller forces a refresh with `invalidateDerivedRecent()`.
const DERIVED_RECENT_TTL_MS = 30000;

/**
 * Query of a derived "recently played" source. ONLY a source in `backgroundSources` (refreshed in the background,
 * stale-while-revalidate) may return a Promise.
 * @typedef {() => (import('../types.js').RecentGameEntry[] | Promise<import('../types.js').RecentGameEntry[]>)} RecentFetcher
 */

/**
 * @param {Object} deps
 * @param {import('../types.js').Logger} [deps.log]
 * @param {RecentFetcher} deps.fetchSteamRecent
 * @param {RecentFetcher} deps.fetchRetroarchRecent
 * @param {Record<string, RecentFetcher>} [deps.emulatorFetchers] queries of the `derivedRecent` registry emulators by id (main
 *   builds them from the `recent.fetch`es of lib/launchers/emulator-sources/; missing → empty list)
 * @param {string[]} [deps.backgroundSources] derived source ids refreshed in the background (stale-while-revalidate)
 * @param {number} [deps.refreshDelayMs] delay of the background refresh (the first paint must not compete with it)
 * @param {() => void} [deps.onDerivedChanged] a background refresh actually changed a list
 */
function createDerivedRecentCache({
    log = () => {}, fetchSteamRecent, fetchRetroarchRecent, emulatorFetchers = {},
    backgroundSources = [], refreshDelayMs = 0, onDerivedChanged = () => {},
}) {
    const backgroundSet = new Set(backgroundSources);
    // A SEPARATE `at` timestamp per source (not a shared one) — so invalidating one source (`invalidateDerivedRecent(id)`) does not force
    // a synchronous rescan of the other 5 too
    /** @type {Record<string, RecentFetcher>} */
    const FETCHERS = { steam: fetchSteamRecent, retroarch: fetchRetroarchRecent };
    for (const id of READ_TIME_RECENT_IDS) {
        if (!FETCHERS[id]) FETCHERS[id] = emulatorFetchers[id] || (() => []);
    }
    const derived = {};
    // `at`: the monotonic time of the last fetch (`-Infinity` = never / invalidated — a wall-clock jump must not freeze the cache)
    for (const id of READ_TIME_RECENT_IDS) derived[id] = { at: -Infinity, list: [] };

    // `appIdOrLauncherId`: either a raw `spawnGame()` appId (the caller does not know exactly which derived source it belongs to — e.g. the
    // launch controller's `bringToFront()`), or directly a launcherId from `READ_TIME_RECENT_IDS` (the cover download wrappers know it
    // already). WITHOUT an argument clears ALL sources (a launcher variant switch, a full games refresh).
    function invalidateDerivedRecent(appIdOrLauncherId) {
        if (appIdOrLauncherId === undefined) {
            for (const id of READ_TIME_RECENT_IDS) derived[id].at = -Infinity;
            return;
        }
        const source = derivedSourceForAppId(appIdOrLauncherId);
        if (source) derived[source].at = -Infinity;
    }

    // Stale-while-revalidate: for the `backgroundSources` (the expensive ones built on a full library scan) an expired cache is NOT
    // refreshed synchronously; the old (empty at startup) list is returned and the refresh runs in the background after `refreshDelayMs`
    // (the fetch may be a Promise); on an actual change ONE `onDerivedChanged()` (main pushes `running-changed`). A failed fetch (a scan
    // resting after a timeout — the NAS off —, the scan pool cooling down) keeps the last good list, and is tried again after the TTL.
    const pendingRefresh = new Set();
    let refreshTimer = null;
    let refreshing = false;

    function scheduleRefresh(launcherId) {
        pendingRefresh.add(launcherId);
        if (refreshing || refreshTimer) return;
        refreshTimer = setTimeout(runRefresh, refreshDelayMs);
    }

    async function runRefresh() {
        refreshTimer = null;
        refreshing = true;
        let changed = false;
        try {
            while (pendingRefresh.size) {
                const [id] = pendingRefresh;
                pendingRefresh.delete(id);
                const entry = derived[id];
                const fetch = FETCHERS[id] || (() => []);
                let list;
                try { list = await fetch(); } catch (err) {
                    log(`Recently played (${id}) refresh error — the last list stays: ${err && err.message ? err.message : err}`);
                    list = entry.list;
                }
                if (!Array.isArray(list)) list = [];
                entry.at = performance.now();
                if (JSON.stringify(list) !== JSON.stringify(entry.list)) changed = true;
                entry.list = list;
                await new Promise((resolve) => setImmediate(resolve)); // let the IPC queue drain
            }
        } finally {
            refreshing = false;
        }
        if (changed) {
            try { onDerivedChanged(); } catch (err) { log(`Derived recent refresh signal error: ${err.message}`); }
        }
    }

    function derivedRecentGames(launcherId) {
        const entry = derived[launcherId];
        if (!entry) return [];
        const now = performance.now();
        if (now - entry.at > DERIVED_RECENT_TTL_MS) {
            if (backgroundSet.has(launcherId)) {
                // Do not reschedule on every call during the pending period — `at` is set to the real time at the end of the refresh anyway.
                entry.at = now;
                scheduleRefresh(launcherId);
                return entry.list;
            }
            const fetch = FETCHERS[launcherId] || (() => []);
            try { entry.list = fetch(); } catch (err) { log(`Recently played (${launcherId}) error — the last list stays: ${err.message}`); }
            entry.at = now;
        }
        return entry.list;
    }

    return { derivedRecentGames, invalidateDerivedRecent };
}

module.exports = {
    createDerivedRecentCache, DERIVED_RECENT_TTL_MS, derivedSourceForAppId, DERIVED_RECENT_LAUNCHER_IDS, READ_TIME_RECENT_IDS,
};
