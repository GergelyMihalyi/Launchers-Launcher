'use strict';

// lib/games/metadata/rdb-serial-metadata.js — the PS2 / PSP games' details from RetroArch's own content database, looked up by the disc
// serial: the serial form, the worker's join, the background index.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const { buildFakeRdb } = require('../../helpers/fixtures.js');
const { createRdbSerialMetadata, indexRdbSerials, rdbSerial } = require('../../../lib/games/metadata/rdb-serial-metadata.js');

const SYSTEM = 'Sony - PlayStation 2';
// Shaped like the PS2 database (2026-12-06): the genre / players often sit on ONE region's row only.
const ROWS = [
    { name: 'Ratchet & Clank (USA)', serial: 'SCUS-97199', developer: 'Insomniac Games', releaseyear: 2002 },
    { name: 'Ratchet & Clank (Europe)', serial: 'SCES-50916', genre: 'Action / Platformer', users: 1 },
    { name: 'TimeSplitters 2 (USA)', serial: 'SLUS-20314', genre: 'Shooter', developer: 'Free Radical Design', users: 4 },
    { name: 'Unknown Demo (USA)', serial: 'SLUS-29999' },
];

test('rdbSerial — the database\'s `XXXX-12345` from PPSSPP\'s / a boot file\'s form; anything else → empty', () => {
    assert.equal(rdbSerial('SLUS-20314'), 'SLUS-20314');
    assert.equal(rdbSerial('ulus10041'), 'ULUS-10041');
    assert.equal(rdbSerial('SLUS_203.14'), 'SLUS-20314');
    assert.equal(rdbSerial(' SCES-50916 '), 'SCES-50916');
    for (const bad of ['', 'SLUS-2031', 'NPJH50465X', 'ABC-12345', null, 42]) assert.equal(rdbSerial(bad), '');
});

test('indexRdbSerials — the serial\'s own rows first, then the other versions of the title; not a database → null', () => {
    const dir = tmpDir('rdb-serial-');
    const rdb = writeFile(dir, `${SYSTEM}.rdb`, buildFakeRdb(ROWS));
    assert.deepEqual(indexRdbSerials(rdb, ['SCUS-97199', 'SLUS-20314', 'SLUS-29999', 'SLUS-00000']), {
        'SCUS-97199': { developer: 'Insomniac Games', year: 2002, genres: ['Action', 'Platformer'], players: 1 },
        'SLUS-20314': { developer: 'Free Radical Design', genres: ['Shooter'], players: 4 },
        'SLUS-29999': null,
        'SLUS-00000': null,
    });
    fs.writeFileSync(rdb, 'not a database');
    assert.equal(indexRdbSerials(rdb, ['SCUS-97199']), null);
});

// A RetroArch config root with its own `database/rdb` folder + the emulator's game list.
function fakeSetup({ games, rows = ROWS }) {
    const root = tmpDir('ra-root-');
    if (rows) writeFile(root, path.join('database', 'rdb', `${SYSTEM}.rdb`), buildFakeRdb(rows));
    const state = { games };
    let runs = 0;
    const logs = [];
    const meta = createRdbSerialMetadata({
        sources: { pcsx2: { system: SYSTEM, serial: (p) => p.serial, rowSerial: (r) => r.serial } },
        cacheDir: tmpDir('rdb-meta-cache-'),
        configRoot: () => root,
        loadRows: async () => state.games,
        runIndex: async (rdbPath, serials) => { runs++; return indexRdbSerials(rdbPath, serials); },
        log: (m) => logs.push(m),
        homeDir: tmpDir('rdb-home-'),
        installations: [],
    });
    return { root, state, meta, logs, runs: () => runs };
}

test('createRdbSerialMetadata — refresh indexes the machine\'s serials once; get / peekRows read the index; a new game → re-indexed', async () => {
    const s = fakeSetup({ games: [{ serial: 'SCUS-97199' }, { serial: 'SLUS_203.14' }, { serial: '' }] });
    assert.deepEqual(await s.meta.peekRows('pcsx2', [{ serial: 'SCUS-97199' }]), [null]); // no index yet, the read starts nothing
    assert.equal(s.runs(), 0);
    await s.meta.refresh();
    assert.equal(s.runs(), 1);
    assert.ok(s.logs.some((l) => l.includes('[rdb-meta] pcsx2: 2 games indexed, 2 with details')));
    assert.equal((await s.meta.get('pcsx2', { serial: 'SLUS-20314' })).players, 4);
    assert.deepEqual((await s.meta.peekRows('pcsx2', [{ serial: 'scus-97199' }, { serial: 'SLUS-29999' }, {}])).map((m) => m && m.genres),
        [['Action', 'Platformer'], null, null]);
    await s.meta.refresh();
    assert.equal(s.runs(), 1); // the database and the game list unchanged
    s.state.games = [...s.state.games, { serial: 'SLUS-29999' }];
    await s.meta.refresh();
    assert.equal(s.runs(), 2);
    assert.deepEqual(await s.meta.peekRows('pcsx2', [{ serial: 'SLUS-29999' }]), [null]);
});

test('createRdbSerialMetadata — get of an unknown serial starts ONE background index per run; no database / unknown source → nothing', async () => {
    const s = fakeSetup({ games: [{ serial: 'SLUS-20314' }] });
    assert.equal(await s.meta.get('pcsx2', { serial: 'SLUS-20314' }), null); // no index yet → a background job
    assert.equal(await s.meta.get('pcsx2', { serial: 'SLUS-20314' }), null);
    await s.meta.refresh(); // waits for the running job
    assert.equal(s.runs(), 1);
    assert.equal((await s.meta.get('pcsx2', { serial: 'SLUS-20314' })).developer, 'Free Radical Design');
    assert.equal(await s.meta.get('nope', { serial: 'SLUS-20314' }), null);
    assert.deepEqual(await s.meta.peekRows('nope', [{ serial: 'SLUS-20314' }]), [null]);

    const noDb = fakeSetup({ games: [{ serial: 'SLUS-20314' }], rows: null });
    await noDb.meta.refresh();
    assert.equal(noDb.runs(), 0);
    assert.equal(await noDb.meta.get('pcsx2', { serial: 'SLUS-20314' }), null);
});
