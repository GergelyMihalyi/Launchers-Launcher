'use strict';

// lib/launchers/shared/multi-disc.js — multi-disc games as one row: the `.m3u` parser, the "(Disc N)" file-name tag, the merge.

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseM3u, discTag, stripDiscTag, mergeMultiDisc, fileNameDiscSet } = require('../../../lib/launchers/shared/multi-disc.js');

test('parseM3u — entries relative to the playlist, comments / blank lines / BOM / CRLF skipped, `\\` as `/`, duplicates once', () => {
    const text = '﻿#EXTM3U\r\nGame (Disc 1).cue\r\n\r\n# a comment\r\n.hidden\\Game (Disc 2).cue\r\n/abs/Game (Disc 3).chd\r\nGame (Disc 1).cue\r\n';
    assert.deepEqual(parseM3u(text, '/roms/psx/Game.m3u'), [
        '/roms/psx/Game (Disc 1).cue',
        '/roms/psx/.hidden/Game (Disc 2).cue',
        '/abs/Game (Disc 3).chd',
    ]);
    assert.deepEqual(parseM3u('', '/x/y.m3u'), []);
    assert.deepEqual(parseM3u(null, '/x/y.m3u'), []);
});

test('discTag — the usual disc tags, the base without the tag', () => {
    assert.deepEqual(discTag('Final Fantasy VII (USA) (Disc 2).cue'), { base: 'Final Fantasy VII (USA)', key: 'final fantasy vii (usa)', disc: 2 });
    assert.deepEqual(discTag('Metal Gear Solid disc 1.cue'), { base: 'Metal Gear Solid', key: 'metal gear solid', disc: 1 });
    assert.equal(discTag('Xenosaga II (Disc 2 of 2) (Europe).iso').base, 'Xenosaga II (Europe)');
    assert.equal(discTag('Xenosaga II (Disc 2 of 2) (Europe).iso').disc, 2);
    assert.equal(discTag('[Disk 3] Riven.chd').disc, 3);
    assert.deepEqual(discTag('FF8_CD4.bin'), { base: 'FF8', key: 'ff8', disc: 4 });
    assert.equal(discTag('Parasite Eve - CD2.cue').base, 'Parasite Eve');
});

test('discTag — no false tags: a word ending in "cd", "Discworld", a year after "Disc", no number', () => {
    assert.equal(discTag('ABCD 2.cue'), null);
    assert.equal(discTag('Discworld II.cue'), null);
    assert.equal(discTag('Official Demo Disc 2003.iso'), null);
    assert.equal(discTag('Rally Cross (CD).cue'), null);
    assert.equal(discTag('Tekken 3.cue'), null);
});

test('stripDiscTag — the title without its trailing tag; an untagged title unchanged', () => {
    assert.equal(stripDiscTag('Final Fantasy VII (Disc 1)'), 'Final Fantasy VII');
    assert.equal(stripDiscTag('Tekken 3'), 'Tekken 3');
    assert.equal(stripDiscTag(''), '');
});

const row = (id, name, path, lastPlayedAt = null, extra = {}) => ({ id, name, path, serial: id.startsWith('p:') ? null : id, lastPlayedAt, ...extra });

test('mergeMultiDisc — a playlist: one row launching the .m3u, the first disc\'s id / serial / cover, the latest session, its discs gone', () => {
    const d1 = row('SLUS-1', 'Game (Disc 1)', '/r/Game (Disc 1).cue', 1000, { cover: '/c/1.png', coverName: 'Game (USA) (Disc 1)' });
    const d2 = row('SLUS-2', 'Game (Disc 2)', '/r/.h/Game (Disc 2).cue', 5000);
    const other = row('SLUS-9', 'Other', '/r/Other.cue');
    const out = mergeMultiDisc([d1, d2, other], {
        playlists: [{ path: '/r/Game.m3u', discs: ['/r/Game (Disc 1).cue', '/r/.h/Game (Disc 2).cue'] }],
        setOf: fileNameDiscSet,
    });
    assert.equal(out.length, 2);
    const game = out.find((g) => g.path === '/r/Game.m3u');
    assert.deepEqual(game, {
        id: 'SLUS-1', name: 'Game', path: '/r/Game.m3u', serial: 'SLUS-1', lastPlayedAt: 5000, cover: '/c/1.png',
        coverName: 'Game (USA) (Disc 1)', discs: 2,
    });
    assert.ok(out.includes(other));
});

test('mergeMultiDisc — a playlist none of whose discs was scanned → the caller\'s fallback row (or nothing)', () => {
    const fallback = (p) => ({ id: 'p:x', name: 'Lone', path: p });
    assert.deepEqual(mergeMultiDisc([], { playlists: [{ path: '/r/Lone.m3u', discs: ['/r/missing.cue'] }], playlistRow: fallback }),
        [{ id: 'p:x', name: 'Lone', path: '/r/Lone.m3u' }]);
    assert.deepEqual(mergeMultiDisc([], { playlists: [{ path: '/r/Lone.m3u', discs: [] }] }), []);
});

test('mergeMultiDisc — the discs of a set in one folder: one row, the set name, launching the LAST PLAYED disc, the id of disc 1', () => {
    const sets = { 'SLUS-1': { key: 'set:0', name: 'Metal Gear Solid', order: 0 }, 'SLUS-2': { key: 'set:0', name: 'Metal Gear Solid', order: 1 } };
    const d2 = row('SLUS-2', 'Metal Gear Solid (Disc 2)', '/r/mgs/mgs2.cue', 9000);
    const d1 = row('SLUS-1', 'Metal Gear Solid (Disc 1)', '/r/mgs/mgs1.cue', 3000);
    const out = mergeMultiDisc([d2, d1], { setOf: (g) => sets[g.serial] || null });
    assert.equal(out.length, 1);
    assert.equal(out[0].id, 'SLUS-1');
    assert.equal(out[0].serial, 'SLUS-1');
    assert.equal(out[0].name, 'Metal Gear Solid');
    assert.equal(out[0].path, '/r/mgs/mgs2.cue');
    assert.equal(out[0].lastPlayedAt, 9000);
    assert.equal(out[0].discs, 2);
});

test('mergeMultiDisc — never played → disc 1 launches; the same set in two folders stays two rows; a lone tagged disc is untouched', () => {
    const a1 = row('p:a1', 'Riven (Disc 1)', '/r/a/Riven (Disc 1).cue');
    const a2 = row('p:a2', 'Riven (Disc 2)', '/r/a/Riven (Disc 2).cue');
    const b1 = row('p:b1', 'Riven (Disc 1)', '/r/b/Riven (Disc 1).cue');
    const lone = row('p:l', 'Myst (Disc 1)', '/r/a/Myst (Disc 1).cue');
    const out = mergeMultiDisc([a2, a1, b1, lone], { setOf: fileNameDiscSet });
    assert.equal(out.length, 3);
    const merged = out.find((g) => g.discs === 2);
    assert.equal(merged.path, '/r/a/Riven (Disc 1).cue');
    assert.equal(merged.name, 'Riven');
    assert.equal(merged.id, 'p:a1');
    assert.ok(out.includes(b1));
    assert.ok(out.includes(lone));
    assert.equal(lone.discs, undefined);
});

test('fileNameDiscSet — the group key from the file name, the title from the row\'s own name', () => {
    assert.deepEqual(fileNameDiscSet(row('X-1', 'Xenosaga Episode II', '/r/Xeno (Disc 1).iso')), { key: 'tag:xeno', name: 'Xenosaga Episode II', order: 1 });
    assert.equal(fileNameDiscSet(row('X-1', 'Tekken 3', '/r/Tekken 3.cue')), null);
});
