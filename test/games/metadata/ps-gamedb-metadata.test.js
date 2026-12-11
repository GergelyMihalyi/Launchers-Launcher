'use strict';

// lib/games/metadata/ps-gamedb-metadata.js — the DuckStation games' details from DuckStation's own gamedb.yaml (its `metadata:` blocks).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const { createPsGameDbMetadata } = require('../../../lib/games/metadata/ps-gamedb-metadata.js');

const GAMEDB = [
    'SLUS-00594:',
    '  name: "Metal Gear Solid (Disc 1)"',
    '  metadata:',
    '    developer: "KCE Japan"',
    '    releaseDate: "1998-10-21"',
    '    genre: "Action / Stealth"',
    '    maxPlayers: 1',
    'SCUS-94426:',
    '  name: "Crash Team Racing"',
    '  metadata:',
    '    publisher: "Sony"',
    '    genre: "Racing"',
    '    maxPlayers: 4',
    'SLUS-00553:',
    '  name: "No Metadata"',
].join('\n');

function fakeSource(file) {
    return { duckstation: { file: () => file, serial: (p) => p.serial, rowSerial: (r) => r.serial } };
}

test('createPsGameDbMetadata — get by the launch params\' serial (any case), peekRows one entry per row; unknown / no metadata → null', async () => {
    const dir = tmpDir('duck-gamedb-');
    const file = writeFile(dir, 'gamedb.yaml', GAMEDB);
    const meta = createPsGameDbMetadata({ sources: fakeSource(file) });
    assert.deepEqual(await meta.get('duckstation', { serial: 'slus-00594' }),
        { developer: 'KCE Japan', genres: ['Action', 'Stealth'], year: 1998, players: 1 });
    assert.equal(await meta.get('duckstation', { serial: 'SLUS-00553' }), null);
    assert.equal(await meta.get('duckstation', { serial: 'SLUS-99999' }), null);
    assert.equal(await meta.get('duckstation', {}), null);
    assert.deepEqual(await meta.peekRows('duckstation', [{ serial: 'SCUS-94426' }, { serial: '' }, { serial: 'SLUS-00594' }]), [
        { developer: 'Sony', genres: ['Racing'], players: 4 }, null, { developer: 'KCE Japan', genres: ['Action', 'Stealth'], year: 1998, players: 1 },
    ]);
});

test('createPsGameDbMetadata — a changed file (a DuckStation update) is read again; no file → null for every row, never throws', async () => {
    const dir = tmpDir('duck-gamedb-');
    const file = path.join(dir, 'gamedb.yaml');
    fs.writeFileSync(file, GAMEDB);
    const meta = createPsGameDbMetadata({ sources: fakeSource(file) });
    assert.equal((await meta.get('duckstation', { serial: 'SCUS-94426' })).players, 4);
    fs.writeFileSync(file, `${GAMEDB.replace('maxPlayers: 4', 'maxPlayers: 2')}\n`); // a different size → a different signature
    assert.equal((await meta.get('duckstation', { serial: 'SCUS-94426' })).players, 2);

    const missing = createPsGameDbMetadata({ sources: fakeSource(path.join(dir, 'nope.yaml')) });
    assert.equal(await missing.get('duckstation', { serial: 'SCUS-94426' }), null);
    assert.deepEqual(await missing.peekRows('duckstation', [{ serial: 'SCUS-94426' }]), [null]);
    const none = createPsGameDbMetadata({ sources: fakeSource(null) });
    assert.equal(await none.get('duckstation', { serial: 'SCUS-94426' }), null);
});

test('createPsGameDbMetadata — unused for the idle time the text is dropped; the next use reads it again', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const file = writeFile(tmpDir('duck-gamedb-'), 'gamedb.yaml', GAMEDB);
    const fsp = require('node:fs/promises');
    const reads = t.mock.method(fsp, 'readFile');
    const meta = createPsGameDbMetadata({ sources: fakeSource(file), idleDropMs: 1000 });
    await meta.get('duckstation', { serial: 'SCUS-94426' });
    t.mock.timers.tick(900);
    await meta.get('duckstation', { serial: 'SCUS-94426' });
    t.mock.timers.tick(900);
    assert.equal(reads.mock.callCount(), 1, 'every use pushes the drop back');
    t.mock.timers.tick(200);
    assert.equal((await meta.get('duckstation', { serial: 'SCUS-94426' })).players, 4);
    assert.equal(reads.mock.callCount(), 2);
});
