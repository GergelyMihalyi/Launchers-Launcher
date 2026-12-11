// @ts-check
'use strict';

// The per-launcher MRU list of "recently launched games" — merged into the home screen's recently played strips. Pure helper — main
// keeps the `recentGames` config key ({ "<launcherId>": [entry, ...] }, lib/config/config.js); the `entry` shape:
//   { key, name, cover, kind, params, lastLaunchedAt }
// where `kind` is the launch kind (`steam`, `heroic`, `retroarch`, a registry emulator id, `custom` …) and `params` re-invokes the launch
// IPC (steam: { appid }; heroic: { appName, runner }; retroarch: { system, path }; an emulator: its registry `launchParams`).

const { gameKey } = require('../../shared/game-key.js');

// The length of the home screen's "Recently played" strip — and the cap of every source's own list (stored per launcher, derived at
// read time), so the merged top N is the real N most recent games even when one launcher played them all.
const MAX_RECENT = 12;

// By the CONTRACT of the `findRecentlyPlayed()`-style derived-source helpers (steam/retroarch/pcsx2/rpcs3/ppsspp/duckstation/
// lutris-library.js) the final `lastLaunchedAt` is always an ISO 8601 STRING, not the internal ms-epoch number —
// `mergeRecentGameLists()` in `lib/recent/usage.js` sorts with `Date.parse(entry.lastLaunchedAt)`, which gives NaN for a raw number.
// Every such helper calls THIS instead of using the raw ms.
function msToLaunchedAt(ms) {
    return new Date(ms).toISOString();
}

// A new launch goes to the front of the list: deduped on `key` (the earlier instance drops out, so it does not duplicate and moves to
// the front with the freshest timestamp), finally cut to MAX_RECENT. `list` may be anything (missing key → undefined) — always returns
// an array.
function pushRecentGame(list, entry, max = MAX_RECENT) {
    const base = Array.isArray(list) ? list : [];
    if (!entry || !entry.key) return base.slice(0, max);
    const rest = base.filter((e) => e && e.key !== entry.key);
    return [entry, ...rest].slice(0, max);
}

// The SHARED core of the "recently played" list building repeated in the launcher modules: filter (timestamp > 0) → sort desc →
// slice(max) → map to the recentGames shape. `timeMs(g)` is a RAW ms epoch (the unit is the caller's job — Steam's `LastPlayed` is in
// seconds, `*1000` there); the helper does the `msToLaunchedAt()` conversion so a new module cannot forget it (the raw ms number gave
// `NaN` in `Date.parse()`). Background: docs/dev/config-keys.md#games
function buildRecentEntries(games, {
    timeMs, max = MAX_RECENT, key, kind, params,
}) {
    return (Array.isArray(games) ? games : [])
        .map((g) => ({ g, ms: timeMs(g) }))
        .filter((e) => e.ms > 0)
        .sort((a, b) => b.ms - a.ms)
        .slice(0, Math.max(0, max))
        .map(({ g, ms }) => ({
            key: key(g),
            name: g.name,
            cover: g.cover || null,
            kind,
            params: params(g),
            lastLaunchedAt: msToLaunchedAt(ms),
        }));
}

// The "recently played" of a SCANNED emulator game list whose rows carry the emulator's own `lastPlayedAt` (ms; `playtime.dat` /
// `[PlayTime]`) — key `<kind>-game-<id>`. The disc-image emulators' (pcsx2 / duckstation / ppsspp) recent list is this with the
// registry's launch params (`scanRecentFor`, lib/launchers/emulator-sources/).
/** @param {any[]} games @param {{ kind: string, params: (g: any) => Object }} spec @param {number} [max] */
function recentFromScannedGames(games, { kind, params }, max = MAX_RECENT) {
    return buildRecentEntries(games, { timeMs: (g) => g.lastPlayedAt, max, key: (g) => gameKey(kind, g.id), kind, params });
}

module.exports = {
    pushRecentGame, MAX_RECENT, msToLaunchedAt, buildRecentEntries, recentFromScannedGames,
};
