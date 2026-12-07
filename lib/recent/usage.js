// @ts-check
'use strict';

// Bookkeeping of the `usage` + `recentGames` config keys + the launcher payload's `running` flag.
//
// Factory: the caller (main.js) injects `config`, the logger and the steam/retroarch "recently played" query thunks (those know the
// lib/*-library modules + the machine-specific paths, this module does not). The `running-changed` IPC push stays with the caller — the
// module only returns data / writes its own cache.

const { pushRecentGame } = require('./recent-games.js');
const { createFavoriteGames } = require('./favorite-games.js');

// TTL of the steam/retroarch derived "recently played" cache: `get-continue-games` asks for it on every Games-strip refresh,
// it must not read the filesystem on every tick. On return from a game the caller forces a refresh with `invalidateDerivedRecent()`.
const DERIVED_RECENT_TTL_MS = 30000;

// Upper sanity bound of a game session. Above it (a stuck `bringToFront`, time measured across suspend/resume, a clock change) it is not
// booked — not credible data.
const MAX_SESSION_MS = 24 * 60 * 60 * 1000;

// Merges several `recentGames`-shaped lists: dedup on `key` (AFTER sorting, the freshest instance stays), descending by `lastLaunchedAt`,
// cut to `max`. Called by `globalRecentGames()`; main merges the async Lutris list with it too. Module-level.
function mergeRecentGameLists(lists, max = 3) {
    const all = lists.flat().filter((e) => e && e.key)
        .sort((a, b) => (Date.parse(b.lastLaunchedAt) || 0) - (Date.parse(a.lastLaunchedAt) || 0));
    const seen = new Set();
    const merged = [];
    for (const e of all) {
        if (seen.has(e.key)) continue;
        seen.add(e.key);
        merged.push(e);
    }
    return merged.slice(0, Math.max(0, max));
}

// A derived entry's time is the launcher's OWN bookkeeping — which a session that did not end cleanly never reaches: RecompLauncher
// writes `last_played` when the game exits, so a PS + Select force close (it stops RecompLauncher together with the game), a crash or a
// power cut leaves the previous time, and the game sinks out of the "Continue" list. Our own launch time is its floor: the fresher of
// the two counts (as in the details' "last played"). A derived entry's `key` IS the `spawnGame()` appId (`<launcher>-game-<id>`,
// the `usage` key) for Steam / RPCS3 / PCSX2 / PPSSPP / DuckStation / RecompLauncher; RetroArch's is not (no-op — it books at load).
// Pure; an entry without a fresher launch of ours stays the same object.
/** @param {any[]} list @param {Record<string, any>} usageMap */
function withOwnLaunchTimes(list, usageMap) {
    if (!Array.isArray(list)) return [];
    if (!usageMap || typeof usageMap !== 'object') return list;
    return list.map((e) => {
        if (!e || typeof e.key !== 'string' || !Object.prototype.hasOwnProperty.call(usageMap, e.key)) return e;
        const own = usageMap[e.key];
        const ownMs = own && typeof own.lastLaunchedAt === 'string' ? Date.parse(own.lastLaunchedAt) : NaN;
        return ownMs > (Date.parse(e.lastLaunchedAt) || 0) ? { ...e, lastLaunchedAt: new Date(ownMs).toISOString() } : e;
    });
}

// The "recently played" launchers whose source is derived from their own data at READ time (no launch-time bookkeeping):
// Steam/RetroArch + the registry's `derivedRecent` emulators (PCSX2, RPCS3, PPSSPP, DuckStation — from their own playtime files).
const { DERIVED_RECENT_IDS, NATIVE_RECENT_IDS } = require('../../shared/launcher-registry.js');
const { launcherIdOfAppId } = require('../../shared/game-key.js');
const DERIVED_RECENT_LAUNCHER_IDS = new Set(DERIVED_RECENT_IDS);
// EVERY source with a read-time list (the TTL cache, the fetchers, the invalidation): the derived ones + the registry's `nativeRecent`
// emulators (Ryujinx, Cemu) — whose launch-time `recentGames` list is kept AND merged with their own bookkeeping.
const READ_TIME_RECENT_IDS = new Set([...DERIVED_RECENT_IDS, ...NATIVE_RECENT_IDS]);

// By the `spawnGame()` appId convention: launching a static launcher card is the launcherId itself (`'pcsx2'`), a game-level launch is
// `<launcherId>-game-<id>` (`'pcsx2-game-42'`), and RetroArch uses a shared `'retroarch-game'` literal (no ROM-level appId). Unknown/
// appId without a read-time list (e.g. Heroic/Dolphin/custom launcher) -> `null`. Module-level (not part of the factory, like
// `mergeRecentGameLists`) — main calls it too, to invalidate the module caches of its own `findInstalledGamesCached()` for the RIGHT
// launcher (see the `invalidateRecent` callback).
function derivedSourceForAppId(appId) {
    const id = launcherIdOfAppId(appId);
    return id && (id === 'retroarch' || READ_TIME_RECENT_IDS.has(id)) ? id : null;
}

/**
 * Query of a derived "recently played" source. ONLY a source in `backgroundSources` (refreshed in the background,
 * stale-while-revalidate) may return a Promise.
 * @typedef {() => (import('../types.js').RecentGameEntry[] | Promise<import('../types.js').RecentGameEntry[]>)} RecentFetcher
 */

/**
 * @param {Object} deps
 * @param {typeof import('../config/config.js')} deps.config
 * @param {import('../types.js').Logger} [deps.log]
 * @param {RecentFetcher} deps.fetchSteamRecent
 * @param {RecentFetcher} deps.fetchRetroarchRecent
 * @param {Record<string, RecentFetcher>} [deps.emulatorFetchers] queries of the `derivedRecent` registry emulators by id (main
 *   builds them from the `recent.fetch`es of lib/launchers/emulator-sources/; missing → empty list)
 * @param {string[]} [deps.backgroundSources] derived source ids refreshed in the background (stale-while-revalidate)
 * @param {number} [deps.refreshDelayMs] delay of the background refresh (the first paint must not compete with it)
 * @param {() => void} [deps.onDerivedChanged] a background refresh actually changed a list
 */
function createUsage({
    config, log = () => {}, fetchSteamRecent, fetchRetroarchRecent, emulatorFetchers = {},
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
    for (const id of READ_TIME_RECENT_IDS) derived[id] = { at: 0, list: [] };

    // `appIdOrLauncherId`: either a raw `spawnGame()` appId (the caller does not know exactly which derived source it belongs to — e.g. the
    // launch controller's `bringToFront()`), or directly a launcherId from `READ_TIME_RECENT_IDS` (the cover download wrappers know it
    // already). WITHOUT an argument (compatibility with the old "clear everything" callers) clears ALL sources.
    function invalidateDerivedRecent(appIdOrLauncherId) {
        if (appIdOrLauncherId === undefined) {
            for (const id of READ_TIME_RECENT_IDS) derived[id].at = 0;
            return;
        }
        const source = derivedSourceForAppId(appIdOrLauncherId);
        if (source) derived[source].at = 0;
    }

    // Stale-while-revalidate: for the `backgroundSources` (the expensive ones built on a full library scan) an expired cache is NOT
    // refreshed synchronously; the old (empty at startup) list is returned and the refresh runs in the background after `refreshDelayMs`
    // (the fetch may be a Promise); on an actual change ONE `onDerivedChanged()` (main pushes `running-changed`).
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
                try { list = await fetch(); } catch (err) { list = []; }
                if (!Array.isArray(list)) list = [];
                entry.at = Date.now();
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
        const now = Date.now();
        if (now - entry.at > DERIVED_RECENT_TTL_MS) {
            if (backgroundSet.has(launcherId)) {
                // Do not reschedule on every call during the pending period — `at` is set to the real time at the end of the refresh anyway.
                entry.at = now;
                scheduleRefresh(launcherId);
                return entry.list;
            }
            const fetch = FETCHERS[launcherId] || (() => []);
            try { entry.list = fetch(); } catch (err) { entry.list = []; }
            entry.at = now;
        }
        return entry.list;
    }

    // Global "Continue" (the latest games of ALL sources): the read-time lists (`READ_TIME_RECENT_IDS`, from the TTL cache; our own
    // launch time as the floor of their time, `withOwnLaunchTimes`) + EVERY stored `recentGames` key (generic, so a new launcher needs no
    // separate wiring here), deduped on `key`, descending by `lastLaunchedAt`, cut to `max`. Lutris (async, mirrored) is merged in later by main.
    function globalRecentGames(max = 3) {
        const usageMap = config.get('usage', {});
        const derived = [...READ_TIME_RECENT_IDS].map((id) => withOwnLaunchTimes(derivedRecentGames(id), usageMap));
        const recent = config.get('recentGames', {});
        const stored = Object.keys(recent)
            .filter((id) => !DERIVED_RECENT_LAUNCHER_IDS.has(id) && Array.isArray(recent[id]))
            .map((id) => recent[id]);
        return mergeRecentGameLists([...derived, ...stored], max);
    }

    // Adds `running` (from the caller's `runningIds` Set) to every launcher object — the `get-launchers` + `launchers-changed` +
    // `running-changed` payload ("● RUNNING" on the sidebar's launcher tiles).
    function decorateLaunchers(launchers, runningIds) {
        return launchers.map((l) => ({ ...l, running: runningIds.has(l.id) }));
    }

    // Today's (by local date) total playtime of the sessions launched from the launcher — the measure of the playtime reminder.
    // `playtimeToday` = `{ date: 'YYYY-MM-DD', ms }`; restarts on a new day. Best effort.
    const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    function todayPlaytimeMs() {
        const rec = config.get('playtimeToday', null);
        return rec && rec.date === localDate() && Number.isFinite(rec.ms) ? rec.ms : 0;
    }

    function addTodayPlaytime(ms) {
        try {
            config.set('playtimeToday', { date: localDate(), ms: todayPlaytimeMs() + ms });
        } catch (err) {
            log(`Today's playtime logging failed: ${err.message}`);
        }
    }

    // Successful launch / switch -> `usage[appId].count++` + timestamp. Best effort (a disk error must not block the launch);
    // `config.patch` leaves the other ids untouched. `name`: the game's shown name (the launch payload's) — kept in the entry, so the
    // Playtime view can name a game no library lookup resolves (emulators, Lutris, custom ROMs); an additive field of the entry.
    /** @param {string} appId @param {string} [name] */
    function recordUsage(appId, name) {
        try {
            const prev = config.get('usage', {})[appId];
            // `config.patch('usage', …)` replaces the whole `usage[appId]` entry — without the `...prev` spread the next launch would drop the
            // playtime fields.
            config.patch('usage', {
                [appId]: {
                    ...prev, count: (prev?.count || 0) + 1, lastLaunchedAt: new Date().toISOString(),
                    ...(typeof name === 'string' && name ? { name } : {}),
                },
            });
        } catch (err) {
            log(`Usage logging failed: ${err.message}`);
        }
    }

    // The length of a closed game session (called by the launch controller's `bringToFront()`). An additive extension of the `usage[appId]`
    // schema: `totalMs` accumulates, `lastSessionMs` is the latest. Best effort; `count`/`lastLaunchedAt` untouched.
    // Returns the new total playtime (ms) — for the renderer's session summary toast; `null` for an invalid/unsaved length.
    function recordUsageDuration(appId, ms) {
        const dur = Number(ms);
        if (!appId || !Number.isFinite(dur) || dur <= 0 || dur > MAX_SESSION_MS) return null;
        addTodayPlaytime(dur);
        try {
            const prev = config.get('usage', {})[appId] || {};
            const totalMs = (prev.totalMs || 0) + dur;
            config.patch('usage', {
                [appId]: {
                    ...prev,
                    totalMs,
                    lastSessionMs: dur,
                },
            });
            return totalMs;
        } catch (err) {
            log(`Usage duration logging failed: ${err.message}`);
            return null;
        }
    }

    // Adds a game launch to the `recentGames` MRU list of the given launcher. Any launcherId is accepted EXCEPT those in
    // `DERIVED_RECENT_LAUNCHER_IDS` (their "recently played" is derived from their OWN data at read time, see `derivedRecentGames` — not
    // booked at launch time). A new launcher needs no change here. Returns whether it actually wrote — the caller decides on the
    // `running-changed` push based on it.
    function recordRecentGame(meta) {
        if (!meta || !meta.launcherId || DERIVED_RECENT_LAUNCHER_IDS.has(meta.launcherId) || !meta.key) return false;
        try {
            const all = config.get('recentGames', {});
            const entry = {
                key: meta.key,
                name: meta.name || meta.key,
                cover: meta.cover || null,
                kind: meta.kind || null,
                params: meta.params || {},
                lastLaunchedAt: new Date().toISOString(),
            };
            config.patch('recentGames', { [meta.launcherId]: pushRecentGame(all[meta.launcherId], entry) });
            return true;
        } catch (err) {
            log(`Recent-game logging failed: ${err.message}`);
            return false;
        }
    }

    // --- Pinned favorite games (+ their manual order): lib/recent/favorite-games.js ---
    const favorites = createFavoriteGames({ config, log });

    return {
        decorateLaunchers, recordUsage, recordUsageDuration, todayPlaytimeMs, recordRecentGame,
        derivedRecentGames, globalRecentGames, invalidateDerivedRecent,
        ...favorites,
    };
}

module.exports = {
    createUsage, DERIVED_RECENT_TTL_MS, MAX_SESSION_MS,
    mergeRecentGameLists, withOwnLaunchTimes, derivedSourceForAppId, DERIVED_RECENT_LAUNCHER_IDS, READ_TIME_RECENT_IDS,
};
