// @ts-check
'use strict';

// RetroArch's "recently played" list with REAL times: the order of its history (lib/launchers/retroarch-history.js), the time of each
// entry from its runtime log (`last_played` of the `.lrtl`, lib/launchers/retroarch-runtime-log.js) — the history has no per-entry time.
// Background: docs/dev/launchers/retroarch.md#recently-played

const { readHistoryEntries, labelFromPath } = require('./retroarch-history.js');
const { readLastPlayedSync } = require('./retroarch-runtime-log.js');
const { msToLaunchedAt } = require('../recent/recent-games.js');

/**
 * The time of each history entry, newest first — RetroArch's order is the truth, the times only place the entries among the other
 * launchers' games. `logged[i]`: the runtime log's last played (ms, written at the session's END; null = no log). The top entry is at
 * least the file's mtime: RetroArch rewrites the history when it launches a ROM that was not on top, so a session still running has it.
 * Walking up from the oldest, every entry is newer than the one below it: a stale log (a session that did not end cleanly) is lifted,
 * and an entry without a time sits 1 ms above the older one — below every game of another launcher played since; with nothing known
 * below it, at the very end of the merged list (1, 2 … ms). `estimated` = the time is only its place, no data of its own. Pure.
 * @param {(number | null)[]} logged @param {number} mtimeMs
 * @returns {{ ms: number, estimated: boolean }[]}
 */
function historyTimes(logged, mtimeMs) {
    const own = logged.map((t, i) => Math.max(t && t > 0 ? t : 0, i === 0 && mtimeMs > 0 ? mtimeMs : 0));
    /** @type {{ ms: number, estimated: boolean }[]} */
    const out = [];
    let below = 0;
    for (let i = own.length - 1; i >= 0; i--) {
        const ms = Math.max(own[i], below + 1);
        out[i] = { ms, estimated: !(own[i] > 0) };
        below = ms;
    }
    return out;
}

/**
 * The most recently played (at most `max`) ROMs as `recentGames` entries; an entry whose time is only its place carries
 * `timeEstimated: true` (the strip does not show it as "last played"). No history → []. Sync, a few small local files. Never throws.
 * @param {string} retroarchRoot @param {number} max
 * @returns {import('../types.js').RecentGameEntry[]}
 */
function findRecentlyPlayed(retroarchRoot, max) {
    const { entries, mtimeMs } = readHistoryEntries(retroarchRoot, max);
    if (!entries.length) return [];
    const names = entries.map((e) => labelFromPath(e.params.path));
    const logged = readLastPlayedSync(retroarchRoot, names);
    const times = historyTimes(names.map((n) => (n && logged.get(n)) || null), mtimeMs);
    return entries.map((e, i) => ({
        ...e,
        lastLaunchedAt: msToLaunchedAt(times[i].ms),
        ...(times[i].estimated ? { timeEstimated: true } : {}),
    }));
}

module.exports = { historyTimes, findRecentlyPlayed };
