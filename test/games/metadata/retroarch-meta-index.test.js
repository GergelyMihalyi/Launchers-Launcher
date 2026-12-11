'use strict';

// lib/games/metadata/retroarch-meta-index.js — one RetroArch playlist × its libretro `.rdb` → the details of its games by label: the pure
// join and the scan worker's job (the index store around it: retroarch-metadata.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const { buildFakeRdb } = require('../../helpers/fixtures.js');
const {
    indexRetroarchPlaylist, joinPlaylistWithRdb, rowMeta, itemDbKey,
} = require('../../../lib/games/metadata/retroarch-meta-index.js');

// Shaped like the real NES / SNES / PlayStation rows (2026-12-05): a dump often has a bare row (name only) AND a full one with the same
// crc; the playlist scanned with an older database keeps the old name with the publisher (`Xevious (Namco) (Japan)`).
const ROWS = [
    { name: 'Secret of Mana (USA)', description: 'Secret of Mana (USA)', crc: 'D0176B24' },
    {
        name: 'Secret of Mana (USA)', genre: 'Role-playing (RPG)', developer: 'Square', publisher: 'Square Soft', users: 3, releaseyear: 1993,
        crc: 'D0176B24',
    },
    { name: 'Xevious (Japan)', releaseyear: 1984, crc: '4D1E2E76' },
    { name: 'Xevious (Japan) (En)', genre: "Shoot'em Up", developer: 'Bandai Namco', users: 2, releaseyear: 1984, crc: 'D006E0E8' },
    { name: 'Xevious - The Avenger (USA)', genre: 'Action', developer: 'Someone Else', users: 1, crc: 'BC12E525' },
    { name: 'Tetris (USA)', genre: 'Puzzle', developer: 'Nintendo', users: 2, crc: '1394F57E' },
    { name: 'Contra (Japan)', genre: 'Shooter', developer: 'Konami JP', users: 2, crc: 'C2F3E8A9' },
    { name: 'Contra (USA)', genre: 'Shooter', developer: 'Konami', users: 2, crc: '7D3F7E3B' },
    { name: 'Contra (Europe) (Proto)', developer: 'Konami Proto', crc: '11111111' },
    {
        name: 'Crash Bandicoot (USA)', serial: Buffer.from('SCUS-94900', 'latin1'), genre: 'Action / Platform', developer: 'Naughty Dog',
        description: 'Crash runs through 32 levels.', users: 1, releaseyear: 1996,
    },
    { name: 'Unknown Rom (USA)', crc: '22222222' },
];

const item = (label, crc32) => ({ label, crc32 });

test('itemDbKey — the playlist `crc32` field: a crc or a serial, an unidentified item none', () => {
    assert.equal(itemDbKey('396ac362|crc'), 'CRC:396AC362');
    assert.equal(itemDbKey('1A2B|crc'), 'CRC:00001A2B');
    assert.equal(itemDbKey('00000000|crc'), '');
    assert.equal(itemDbKey('SCES-01420|serial'), 'SERIAL:SCES-01420');
    assert.equal(itemDbKey('DETECT'), '');
    assert.equal(itemDbKey(undefined), '');
});

test('rowMeta — the fields; a description repeating the name is none; genres split on " / "; developer else publisher', () => {
    assert.deepEqual(rowMeta({ name: 'Contra III (USA)', description: 'Contra III (USA)' }), {});
    assert.deepEqual(rowMeta({ name: 'Contra III (USA)', description: 'Contra III' }), {});
    assert.deepEqual(rowMeta({
        name: 'X (USA)', description: 'A real text.', genre: 'Adventure / Point & Click / Adventure', publisher: 'Pub', users: 4,
        releaseyear: 1991,
    }), { description: 'A real text.', genres: ['Adventure', 'Point & Click'], developer: 'Pub', players: 4, year: 1991 });
    assert.deepEqual(rowMeta({ name: 'Y', genre: 'N/A', users: 0, releaseyear: 1 }), {});
    assert.deepEqual(rowMeta({ name: 'Z', users: 99, releaseyear: 3000 }), {});
});

test('joinPlaylistWithRdb — crc (all rows of it) / serial, keyed by the playlist label', () => {
    const out = joinPlaylistWithRdb([
        item('Secret of Mana (USA)', 'D0176B24|crc'),
        item('Crash Bandicoot (USA)', 'SCUS-94900|serial'),
    ], ROWS);
    assert.deepEqual(out['Secret of Mana (USA)'], {
        genres: ['Role-playing (RPG)'], developer: 'Square', players: 3, year: 1993,
    });
    assert.deepEqual(out['Crash Bandicoot (USA)'], {
        description: 'Crash runs through 32 levels.', genres: ['Action', 'Platform'], developer: 'Naughty Dog', players: 1, year: 1996,
    });
});

test('joinPlaylistWithRdb — an old-name label: the crc row\'s own name leads to the other versions of the title (not another title)', () => {
    const out = joinPlaylistWithRdb([item('Xevious (Namco) (Japan)', '4D1E2E76|crc')], ROWS);
    // the year from its own row, the rest from `Xevious (Japan) (En)` — never from `Xevious - The Avenger`
    assert.deepEqual(out['Xevious (Namco) (Japan)'], { year: 1984, genres: ["Shoot'em Up"], developer: 'Bandai Namco', players: 2 });
});

test('joinPlaylistWithRdb — the own row wins; a missing field comes from the best other version (USA first, a prototype last)', () => {
    const own = joinPlaylistWithRdb([item('Contra (Japan)', 'C2F3E8A9|crc')], ROWS);
    assert.equal(own['Contra (Japan)'].developer, 'Konami JP');
    const rows = [...ROWS, { name: 'Contra (Germany)', crc: '33333333' }];
    const other = joinPlaylistWithRdb([item('Contra (Germany)', '33333333|crc')], rows);
    assert.equal(other['Contra (Germany)'].developer, 'Konami'); // the USA row, not the Japanese, not the prototype
});

test('joinPlaylistWithRdb — an unidentified item by its label; an unknown parenthesis (publisher) never borrows from another game', () => {
    const out = joinPlaylistWithRdb([
        item('Tetris (USA)', '00000000|crc'),
        item('Tetris (Tengen) (USA)', '00000000|crc'),
        item('Unknown Rom (USA)', '22222222|crc'),
        item('Unknown Rom (USA)', '22222222|crc'),
        item('', '1394F57E|crc'),
    ], ROWS);
    assert.deepEqual(Object.keys(out), ['Tetris (USA)', 'Tetris (Tengen) (USA)', 'Unknown Rom (USA)']);
    assert.equal(out['Tetris (USA)'].developer, 'Nintendo');
    assert.equal(out['Tetris (Tengen) (USA)'], null);
    assert.equal(out['Unknown Rom (USA)'], null);
});

test('joinPlaylistWithRdb — a `__proto__` label is a plain key', () => {
    const out = joinPlaylistWithRdb([item('__proto__', '00000000|crc')], ROWS);
    assert.equal(Object.getPrototypeOf(out), Object.prototype);
    assert.ok(Object.hasOwn(out, '__proto__'));
});

test('indexRetroarchPlaylist — playlist + database file → the label index; a non-database file → null', () => {
    const root = tmpDir('ra-index-');
    const lpl = writeFile(root, 'Nintendo - Nintendo Entertainment System.lpl', JSON.stringify({ version: '1.5', items: [item('Tetris (USA)', '1394F57E|crc')] }));
    const rdb = writeFile(root, 'Nintendo - Nintendo Entertainment System.rdb', buildFakeRdb(ROWS));
    assert.equal(indexRetroarchPlaylist(lpl, rdb)['Tetris (USA)'].developer, 'Nintendo');
    fs.writeFileSync(rdb, 'not a database');
    assert.equal(indexRetroarchPlaylist(lpl, rdb), null);
});
