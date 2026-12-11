// @ts-check
'use strict';

// Bookkeeping of the `usage` + `recentGames` config keys + the launcher payload's `running` flag + the global "Continue" list (the
// read-time lists of ./derived-recent-cache.js merged with the stored ones).
//
// Factory: the caller (main.js) injects `config`, the logger and the "recently played" query thunks (those know the lib/*-library
// modules + the machine-specific paths, this module does not). The `running-changed` IPC push stays with the caller — the module only
// returns data / writes the config.

const { pushRecentGame, MAX_RECENT } = require('./recent-games.js');
const { createFavoriteGames } = require('./favorite-games.js');
const { createDerivedRecentCache, DERIVED_RECENT_LAUNCHER_IDS, READ_TIME_RECENT_IDS } = require('./derived-recent-cache.js');
const { RETROARCH_LAUNCH_APP_ID } = require('../../shared/game-key.js');

// Upper sanity bound of a game session. Above it (a stuck `bringToFront`, time measured across suspend/resume, a clock change) it is not
// booked — not credible data.
const MAX_SESSION_MS = 24 * 60 * 60 * 1000;

// Merges several `recentGames`-shaped lists: dedup on `key` (AFTER sorting, the freshest instance stays), descending by `lastLaunchedAt`,
// cut to `max`. Called by `globalRecentGames()`; main merges the async Lutris list with it too. Module-level.
function mergeRecentGameLists(lists, max = MAX_RECENT) {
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
// the `usage` key) for Steam / RPCS3 / PCSX2 / PPSSPP / DuckStation / RecompLauncher. RetroArch shares ONE usage entry for every ROM
// (`retroarch-game`), so its floor is the latest launch, for the history entry of that ROM `path` only: RetroArch leaves its
// `content_history.lpl` untouched when the launched ROM is already on top, and the file's mtime is the entry's time (2026-12-08, user test).
// Pure; an entry without a fresher launch of ours stays the same object.
/** @param {any[]} list @param {Record<string, any>} usageMap */
function withOwnLaunchTimes(list, usageMap) {
    if (!Array.isArray(list)) return [];
    if (!usageMap || typeof usageMap !== 'object') return list;
    return list.map((e) => {
        const own = e && typeof e === 'object' ? ownLaunchOf(e, usageMap) : null;
        if (!own) return e;
        const ownMs = typeof own.lastLaunchedAt === 'string' ? Date.parse(own.lastLaunchedAt) : NaN;
        if (!(ownMs > (Date.parse(e.lastLaunchedAt) || 0))) return e;
        const { timeEstimated, ...rest } = e; // our launch is a real time
        return { ...rest, lastLaunchedAt: new Date(ownMs).toISOString() };
    });
}

// The `usage` entry of a derived entry's own launches: its key's, or — a RetroArch entry — the shared one when its latest ROM is this one.
/** @param {any} e @param {Record<string, any>} usageMap */
function ownLaunchOf(e, usageMap) {
    const own = (key) => (typeof key === 'string' && Object.prototype.hasOwnProperty.call(usageMap, key) ? usageMap[key] : null);
    const byKey = own(e.key);
    if (byKey || e.kind !== 'retroarch') return byKey;
    const shared = own(RETROARCH_LAUNCH_APP_ID);
    return shared && typeof shared.path === 'string' && e.params && shared.path === e.params.path ? shared : null;
}

/**
 * @param {{ config: typeof import('../config/config.js'), log?: import('../types.js').Logger }
 *   & Parameters<typeof createDerivedRecentCache>[0]} deps the config + the derived "recently played" sources (./derived-recent-cache.js)
 */
function createUsage({ config, log = () => {}, ...recentDeps }) {
    // The read-time "recently played" lists (TTL cache + background refresh): ./derived-recent-cache.js
    const { derivedRecentGames, invalidateDerivedRecent } = createDerivedRecentCache({ log, ...recentDeps });

    // Global "Continue" (the latest games of ALL sources): the read-time lists (`READ_TIME_RECENT_IDS`, from the TTL cache; our own
    // launch time as the floor of their time, `withOwnLaunchTimes`) + EVERY stored `recentGames` key (generic, so a new launcher needs no
    // separate wiring here), deduped on `key`, descending by `lastLaunchedAt`, cut to `max`. Lutris (async) is merged in later (lib/recent/recent-games-merge.js).
    function globalRecentGames(max = MAX_RECENT) {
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
    // `romPath`: the ROM of a launch whose usage entry is shared (RetroArch) — the `withOwnLaunchTimes` floor of its history entry.
    /** @param {string} appId @param {string} [name] @param {string} [romPath] */
    function recordUsage(appId, name, romPath) {
        try {
            const prev = config.get('usage', {})[appId];
            // `config.patch('usage', …)` replaces the whole `usage[appId]` entry — without the `...prev` spread the next launch would drop the
            // playtime fields.
            config.patch('usage', {
                [appId]: {
                    ...prev, count: (prev?.count || 0) + 1, lastLaunchedAt: new Date().toISOString(),
                    ...(typeof name === 'string' && name ? { name } : {}),
                    ...(typeof romPath === 'string' && romPath ? { path: romPath } : {}),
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

module.exports = { createUsage, MAX_SESSION_MS, mergeRecentGameLists, withOwnLaunchTimes };
