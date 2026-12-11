'use strict';

// lib/launchers/cemu-playstats.js — Cemu's own play bookkeeping (the emulated Wii U PDM `PlayStats.dat`).
// The synthetic file follows the one found on the machine (Cemu 2.6): header count 0, the Wind Waker HD entry in slot 0,
// 0 minutes, day 0x2619 (= 2026-09-14), file written at 07:40 UTC that day.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, mkdirp } = require('../helpers/fs.js');
const { parsePlayStats, playStatsPath, readPlayStats, recentFromGames } = require('../../lib/launchers/cemu-playstats.js');

const DAY0 = Date.UTC(2000, 0, 1);
const DAY = 24 * 60 * 60 * 1000;

/** @param {number} headerCount @param {Array<{ slot: number, titleId: string, minutes: number, launches?: number, first?: number, last: number }>} entries */
function buildPlayStats(headerCount, entries) {
    const buf = Buffer.alloc(4 + 256 * 20);
    buf.writeUInt32BE(headerCount, 0);
    for (const e of entries) {
        const off = 4 + e.slot * 20;
        buf.writeUInt32BE(parseInt(e.titleId.slice(0, 8), 16), off);
        buf.writeUInt32BE(parseInt(e.titleId.slice(8), 16), off + 4);
        buf.writeUInt32BE(e.minutes, off + 8);
        buf.writeUInt16BE(e.launches || 1, off + 12);
        buf.writeUInt16BE(e.first || e.last, off + 14);
        buf.writeUInt16BE(e.last, off + 16);
    }
    return buf;
}

test('parsePlayStats — every non-empty slot (the header count may be 0), minutes → ms, the day → its UTC start', () => {
    const buf = buildPlayStats(0, [
        { slot: 0, titleId: '0005000010143600', minutes: 0, last: 0x2619 },
        { slot: 1, titleId: '000500001010ED00', minutes: 125, last: 0x2600 },
    ]);
    const map = parsePlayStats(buf);
    assert.deepEqual([...map.keys()], ['0005000010143600', '000500001010ed00'], 'lowercase hex, as the scanned rows');
    assert.deepEqual(map.get('0005000010143600'), { playtimeMs: 0, lastPlayedAt: Date.UTC(2026, 8, 14) });
    assert.deepEqual(map.get('000500001010ed00'), { playtimeMs: 125 * 60000, lastPlayedAt: DAY0 + 0x2600 * DAY });
});

test('parsePlayStats — the latest day gets the file write time; a never-played day → null; a duplicate keeps the larger values', () => {
    const mtimeMs = Date.parse('2026-09-14T07:40:00Z');
    const buf = buildPlayStats(3, [
        { slot: 0, titleId: '0005000010143600', minutes: 3, last: 0x2619 },
        { slot: 1, titleId: '0005000010101C00', minutes: 7, last: 0 },
        { slot: 2, titleId: '0005000010143600', minutes: 9, last: 0x2610 },
    ]);
    const map = parsePlayStats(buf, { mtimeMs });
    assert.deepEqual(map.get('0005000010143600'), { playtimeMs: 9 * 60000, lastPlayedAt: mtimeMs });
    assert.deepEqual(map.get('0005000010101c00'), { playtimeMs: 7 * 60000, lastPlayedAt: null });
});

test('parsePlayStats — two titles played on the file\'s latest day both get that day\'s start, not the write time', () => {
    const mtimeMs = Date.parse('2026-09-14T21:00:00Z');
    const buf = buildPlayStats(2, [
        { slot: 0, titleId: '0005000010101C00', minutes: 60, last: 0x2619 },
        { slot: 1, titleId: '0005000010143600', minutes: 60, last: 0x2619 },
    ]);
    const map = parsePlayStats(buf, { mtimeMs });
    assert.equal(map.get('0005000010101c00').lastPlayedAt, Date.UTC(2026, 8, 14));
    assert.equal(map.get('0005000010143600').lastPlayedAt, Date.UTC(2026, 8, 14));
});

test('parsePlayStats — empty / short / not a Buffer → empty Map', () => {
    assert.equal(parsePlayStats(Buffer.alloc(0)).size, 0);
    assert.equal(parsePlayStats(Buffer.alloc(10)).size, 0);
    assert.equal(parsePlayStats(/** @type {any} */ ('x')).size, 0);
    assert.equal(parsePlayStats(buildPlayStats(0, [])).size, 0);
});

test('readPlayStats — the file under the mlc (`pdm/80000001`), its write time; missing → empty Map', () => {
    const mlc = tmpDir('gl-cemu-mlc-');
    assert.equal(readPlayStats(mlc).size, 0);
    const file = playStatsPath(mlc);
    assert.equal(file, path.join(mlc, 'usr', 'save', 'system', 'pdm', '80000001', 'PlayStats.dat'));
    mkdirp(path.dirname(file));
    fs.writeFileSync(file, buildPlayStats(1, [{ slot: 0, titleId: '0005000010143600', minutes: 2, last: 0x2619 }]));
    const when = new Date('2026-09-14T07:40:00Z');
    fs.utimesSync(file, when, when);
    assert.deepEqual(readPlayStats(mlc).get('0005000010143600'), { playtimeMs: 120000, lastPlayedAt: when.getTime() });
});

test('recentFromGames — the scanned rows with a last play, newest first, the row launch params; unknown / unplayed out', () => {
    const rows = [
        { id: '0005000010143600', name: 'Wind Waker HD', path: '/wiiu/ww', titleId: '0005000010143600', cover: '/c/ww.png' },
        { id: '000500001010ed00', name: 'Mario Kart 8', path: '/wiiu/mk8', titleId: '000500001010ed00', cover: null },
        { id: 'p:1234', name: 'No meta', path: '/wiiu/x', titleId: null, cover: null },
    ];
    const stats = new Map([
        ['0005000010143600', { playtimeMs: 0, lastPlayedAt: Date.parse('2026-09-14T07:40:00Z') }],
        ['000500001010ed00', { playtimeMs: 60000, lastPlayedAt: null }],
        ['0005000010101c00', { playtimeMs: 60000, lastPlayedAt: Date.parse('2026-09-20T00:00:00Z') }],
    ]);
    const out = recentFromGames(rows, stats, 3);
    assert.deepEqual(out, [{
        key: 'cemu-game-0005000010143600', name: 'Wind Waker HD', cover: '/c/ww.png', kind: 'cemu',
        params: { path: '/wiiu/ww', titleId: '0005000010143600' }, lastLaunchedAt: '2026-09-14T07:40:00.000Z',
    }]);
});
