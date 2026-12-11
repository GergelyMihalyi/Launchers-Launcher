'use strict';

// lib/games/metadata/retroarch-metadata.js — the RetroArch games' details from RetroArch's own content database (`.rdb`): the database
// folder lookup and the background index store (the playlist × database join: retroarch-meta-index.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const { buildFakeRdb } = require('../../helpers/fixtures.js');
const { createRetroarchMetadata, retroarchRdbDirs, findRdbFile } = require('../../../lib/games/metadata/retroarch-metadata.js');
const { indexRetroarchPlaylist } = require('../../../lib/games/metadata/retroarch-meta-index.js');

// The rows the index store's flows need (the join's own cases, shaped like the real NES / SNES / PlayStation rows:
// retroarch-meta-index.test.js).
const ROWS = [
    { name: 'Tetris (USA)', genre: 'Puzzle', developer: 'Nintendo', users: 2, crc: '1394F57E' },
    { name: 'Contra (USA)', genre: 'Shooter', developer: 'Konami', users: 2, crc: '7D3F7E3B' },
    { name: 'Unknown Rom (USA)', crc: '22222222' },
];

const item = (label, crc32) => ({ label, crc32 });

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
