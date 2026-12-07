'use strict';

// lib/games/metadata/retroarch-metadata.js — the RetroArch games' details from RetroArch's own content database (`.rdb`): the playlist ×
// database join, the database folder lookup, the background index.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const { buildFakeRdb } = require('../../helpers/fixtures.js');
const {
    createRetroarchMetadata, indexRetroarchPlaylist, joinPlaylistWithRdb, rowMeta, itemDbKey, retroarchRdbDirs, findRdbFile,
} = require('../../../lib/games/metadata/retroarch-metadata.js');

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

// A RetroArch config root with a playlist + (optionally) a database in its own `database/rdb` folder.
function fakeRetroarch({ system = 'Nintendo - Nintendo Entertainment System', items, rows = ROWS, cfg = '' } = {}) {
    const root = tmpDir('ra-meta-');
    writeFile(root, path.join('playlists', `${system}.lpl`), JSON.stringify({ version: '1.5', items }));
    if (rows) writeFile(root, path.join('database', 'rdb', `${system}.rdb`), buildFakeRdb(rows));
    if (cfg) writeFile(root, 'retroarch.cfg', cfg);
    return { root, system };
}

test('retroarchRdbDirs — the cfg folder (a flatpak `/app/…` → the app\'s files in each installation, `~` expanded) before the defaults', async () => {
    const root = tmpDir('ra-cfg-');
    const home = tmpDir('ra-home-');
    writeFile(root, 'retroarch.cfg', 'content_database_path = "/app/share/libretro/database/rdb"\n');
    const dirs = await retroarchRdbDirs(root, { homeDir: home, installations: ['/u/flatpak', '/s/flatpak'] });
    const flat = (inst) => path.join(inst, 'app', 'org.libretro.RetroArch', 'current', 'active', 'files', 'share', 'libretro', 'database', 'rdb');
    assert.deepEqual(dirs, [flat('/u/flatpak'), flat('/s/flatpak'), path.join(root, 'database', 'rdb'), '/usr/share/libretro/database/rdb']);
    writeFile(root, 'retroarch.cfg', 'content_database_path = "~/my/rdb"\n');
    const native = await retroarchRdbDirs(root, { homeDir: home, installations: [] });
    assert.deepEqual(native.slice(0, 2), [path.join(home, 'my', 'rdb'), path.join(root, 'database', 'rdb')]);
    assert.deepEqual(await retroarchRdbDirs('', { homeDir: home }), []);
});

test('findRdbFile — the first folder holding `<system>.rdb`', async () => {
    const a = tmpDir('rdb-a-');
    const b = tmpDir('rdb-b-');
    writeFile(b, 'Sega - SG-1000.rdb', buildFakeRdb([]));
    assert.equal(await findRdbFile([a, b], 'Sega - SG-1000'), path.join(b, 'Sega - SG-1000.rdb'));
    assert.equal(await findRdbFile([a], 'Sega - SG-1000'), null);
});

test('indexRetroarchPlaylist — playlist + database file → the label index; a non-database file → null', () => {
    const { root, system } = fakeRetroarch({ items: [item('Tetris (USA)', '1394F57E|crc')] });
    const lpl = path.join(root, 'playlists', `${system}.lpl`);
    const rdb = path.join(root, 'database', 'rdb', `${system}.rdb`);
    assert.equal(indexRetroarchPlaylist(lpl, rdb)['Tetris (USA)'].developer, 'Nintendo');
    fs.writeFileSync(rdb, 'not a database');
    assert.equal(indexRetroarchPlaylist(lpl, rdb), null);
});

test('createRetroarchMetadata — an unknown game triggers ONE background index; then answered from the index; rebuilt only on a change', async () => {
    const { root, system } = fakeRetroarch({ items: [item('Tetris (USA)', '1394F57E|crc'), item('Unknown Rom (USA)', '22222222|crc')] });
    const cacheDir = tmpDir('ra-cache-');
    let runs = 0;
    const logs = [];
    const meta = createRetroarchMetadata({
        cacheDir, configRoot: () => root, installations: [], log: (m) => logs.push(m),
        runIndex: async (lpl, rdb) => { runs++; return indexRetroarchPlaylist(lpl, rdb); },
    });
    assert.equal(await meta.peek(system), null); // the filter's read never starts a job
    assert.equal(runs, 0);
    assert.equal(await meta.get(system, 'Tetris (USA)'), null); // no index yet → background job
    assert.equal(await meta.get(system, 'Tetris (USA)'), null); // asked once per run
    await meta.refresh(); // waits for the running job, nothing new
    assert.equal(runs, 1);
    assert.deepEqual(await meta.get(system, 'Tetris (USA)'), { genres: ['Puzzle'], developer: 'Nintendo', players: 2 });
    assert.equal(await meta.get(system, 'Unknown Rom (USA)'), null); // known, nothing found → no new job
    assert.deepEqual(await meta.peek(system), {
        'Tetris (USA)': { genres: ['Puzzle'], developer: 'Nintendo', players: 2 }, 'Unknown Rom (USA)': null,
    });
    assert.equal(await meta.peek('../escape'), null);
    await meta.refresh();
    assert.equal(runs, 1); // playlist + database unchanged
    assert.ok(fs.existsSync(path.join(cacheDir, `${system}.json`)));
    assert.ok(logs.some((l) => l.includes('2 games indexed, 1 with details')));
    // the playlist changed (a new scan) → rebuilt
    writeFile(root, path.join('playlists', `${system}.lpl`), JSON.stringify({
        items: [item('Tetris (USA)', '1394F57E|crc'), item('Contra (USA)', '7D3F7E3B|crc')],
    }));
    await meta.refresh();
    assert.equal(runs, 2);
    assert.equal((await meta.get(system, 'Contra (USA)')).developer, 'Konami');
});

test('createRetroarchMetadata — a failed index keeps the old one; no database / an unsafe system name → nothing, never throws', async () => {
    const { root, system } = fakeRetroarch({ items: [item('Tetris (USA)', '1394F57E|crc')] });
    const cacheDir = tmpDir('ra-cache-');
    let fail = false;
    const meta = createRetroarchMetadata({
        cacheDir, configRoot: () => root, installations: [],
        runIndex: async (lpl, rdb) => (fail ? null : indexRetroarchPlaylist(lpl, rdb)),
    });
    await meta.refresh();
    fail = true;
    writeFile(root, path.join('database', 'rdb', `${system}.rdb`), buildFakeRdb([...ROWS, { name: 'New', crc: '44444444' }]));
    await meta.refresh();
    assert.equal((await meta.get(system, 'Tetris (USA)')).developer, 'Nintendo');

    const noDb = fakeRetroarch({ system: 'My Custom List', items: [item('Tetris (USA)', '1394F57E|crc')], rows: null });
    let ran = false;
    const meta2 = createRetroarchMetadata({ cacheDir: tmpDir('ra-cache-'), configRoot: () => noDb.root, installations: [], runIndex: async () => { ran = true; return {}; } });
    await meta2.refresh();
    assert.equal(await meta2.get('My Custom List', 'Tetris (USA)'), null);
    assert.equal(await meta2.get('../escape', 'Tetris (USA)'), null);
    assert.equal(await meta2.get(noDb.system, ''), null);
    await meta2.refresh();
    assert.equal(ran, false);
});
