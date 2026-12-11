// @ts-check
'use strict';

// Cemu's own play bookkeeping — the emulated Wii U "Play Data Management" file, `<mlc>/usr/save/system/pdm/80000001/PlayStats.dat`
// (the source of Cemu's own game list "Game time" / "Last played" columns; `settings.xml` `<GameCache>` is only its pre-2.0 legacy).
// Parse + read + the "recently played" built on it. Details: docs/dev/launchers/cemu.md#own-playtime-bookkeeping

const { readParsedSync } = require('../fs-read.js');
const path = require('path');
const { recentFromScannedGames, MAX_RECENT } = require('../recent/recent-games.js');

// Layout (Cemu `src/Cafe/IOSU/PDM/iosu_pdm.cpp`, big-endian): u32 `numEntries`, then 256 × 20-byte entries:
//   u32 titleIdHigh, u32 titleIdLow, u32 totalMinutesPlayed, u16 numTimesLaunched,
//   u16 firstLaunchDayIndex, u16 mostRecentDayIndex (days since 2000-01-01, by the UTC clock), u16 padding.
const HEADER_BYTES = 4;
const ENTRY_BYTES = 20;
const MAX_ENTRIES = 256;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_ZERO_MS = Date.UTC(2000, 0, 1);

/**
 * `PlayStats.dat` bytes → Map<title id (16 lowercase hex — as the scanned rows carry it), { playtimeMs, lastPlayedAt }>.
 * EVERY non-empty slot is read, not just the first `numEntries`: on the machine the header said 0 with a real entry in slot 0 (Cemu's
 * own header write did not land — Cemu itself then shows nothing), and a slot past the count is never stale (the count only grows).
 * `lastPlayedAt` has a DAY resolution: the START of that UTC day (never later than the real play — our own launch time, the floor,
 * wins over it), except the latest day of the file when only ONE title was played on it: that one gets the file's write time
 * (`mtimeMs` — the file is rewritten while a game runs, so that is the end of the last session; with two titles on that day it would
 * put the earlier one's play at the later one's end). A duplicate title keeps its larger values.
 * @param {Buffer} buf
 * @param {{ mtimeMs?: number }} [opts]
 */
function parsePlayStats(buf, { mtimeMs } = {}) {
    /** @type {Map<string, { playtimeMs: number, lastPlayedAt: number|null }>} */
    const out = new Map();
    if (!Buffer.isBuffer(buf) || buf.length < HEADER_BYTES + ENTRY_BYTES) return out;
    const count = Math.min(MAX_ENTRIES, Math.floor((buf.length - HEADER_BYTES) / ENTRY_BYTES));
    const mtimeDay = Number.isFinite(mtimeMs) && mtimeMs > DAY_ZERO_MS ? Math.floor((mtimeMs - DAY_ZERO_MS) / DAY_MS) : -1;
    const entries = [];
    for (let i = 0; i < count; i++) {
        const off = HEADER_BYTES + i * ENTRY_BYTES;
        const hi = buf.readUInt32BE(off);
        const lo = buf.readUInt32BE(off + 4);
        if (!hi && !lo) continue;
        const titleId = hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
        entries.push({ titleId, playtimeMs: buf.readUInt32BE(off + 8) * 60 * 1000, day: buf.readUInt16BE(off + 16) });
    }
    const onLatestDay = new Set(entries.filter((e) => e.day === mtimeDay).map((e) => e.titleId));
    for (const { titleId, playtimeMs, day } of entries) {
        const lastPlayedAt = day > 0 ? (day === mtimeDay && onLatestDay.size === 1 ? Number(mtimeMs) : DAY_ZERO_MS + day * DAY_MS) : null;
        const prev = out.get(titleId);
        out.set(titleId, prev ? {
            playtimeMs: Math.max(prev.playtimeMs, playtimeMs),
            lastPlayedAt: Math.max(prev.lastPlayedAt || 0, lastPlayedAt || 0) || null,
        } : { playtimeMs, lastPlayedAt });
    }
    return out;
}

// The file in Cemu's mlc (`mlcRoot` of cemu-library.js — the `settings.xml` override or `<data>/mlc01`).
function playStatsPath(mlc) {
    return path.join(mlc, 'usr', 'save', 'system', 'pdm', '80000001', 'PlayStats.dat');
}

// Read + parse; missing/unreadable → an empty Map, never throws. A 5 KB file — read whole.
function readPlayStats(mlc) {
    return readParsedSync(playStatsPath(mlc), (buf, st) => parsePlayStats(buf, { mtimeMs: st.mtimeMs }), () => new Map());
}

// "Recently played" from the bookkeeping, on the scanned rows (the launch needs the game folder). Merged with the launch-time
// `recentGames.cemu` list (`nativeRecent` in the registry) — the newer one of a game wins.
/** @param {any[]} games @param {Map<string, { lastPlayedAt: number|null }>} stats @param {number} [max] */
function recentFromGames(games, stats, max = MAX_RECENT) {
    const played = (Array.isArray(games) ? games : [])
        .filter((g) => g && g.titleId && stats.has(g.titleId) && stats.get(g.titleId).lastPlayedAt)
        .map((g) => ({ ...g, lastPlayedAt: stats.get(g.titleId).lastPlayedAt }));
    return recentFromScannedGames(played, { kind: 'cemu', params: (g) => ({ path: g.path, titleId: g.titleId }) }, max);
}

module.exports = { parsePlayStats, playStatsPath, readPlayStats, recentFromGames };
