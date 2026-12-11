'use strict';

// lib/downloads/download-owner.js — which launcher (and kind) a download belongs to, from its target path.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { downloadOwner, gameTdbOwnersOf, OTHER_DIRS } = require('../../lib/downloads/download-owner.js');
const { CACHE_ORIGINS } = require('../../lib/games/art-origin.js');

const root = path.join(__dirname, '..', '..');
const catalogIds = new Set(require(path.join(root, 'data', 'launcher-catalog.json')).map((c) => c.id));
const coversRoot = '/home/u/.local/share/launchers-launcher/covers';
const retroarchRoot = '/home/u/.config/retroarch';
const where = { coversRoot, retroarchRoot, gameTdbOwners: { wiitdb: 'dolphin', dstdb: 'melonds' } };
const at = (...parts) => path.join(coversRoot, ...parts);

test('a launcher\'s cover folder → its covers; `<id>-meta` → its game details', () => {
    assert.deepEqual(downloadOwner(at('duckstation', 'SLUS-00594.png'), where), { launcherId: 'duckstation', kind: 'covers' });
    assert.deepEqual(downloadOwner(at('ryujinx-meta', '0100F2C0115B6000.json'), where), { launcherId: 'ryujinx', kind: 'details' });
});

test('the special folders: the Steam store answers → Steam details; a GameTDB database → its emulator; listings / local indexes → none', () => {
    assert.deepEqual(downloadOwner(at('steam-store', '620-english.json.download'), where), { launcherId: 'steam', kind: 'details' });
    assert.deepEqual(downloadOwner(at('gametdb', 'wiitdb.zip'), where), { launcherId: 'dolphin', kind: 'details' });
    assert.equal(downloadOwner(at('gametdb', 'ps3tdb.zip'), where), null, 'a database no emulator here uses');
    assert.equal(downloadOwner(at('libretro-index', 'Sony_-_PlayStation.json'), where), null);
    assert.equal(downloadOwner(at('rdb-meta', 'x.json'), where), null);
});

test('RetroArch\'s own thumbnails → RetroArch covers; anything else (the covers root itself, a temp file, a relative path) → none', () => {
    assert.deepEqual(downloadOwner(path.join(retroarchRoot, 'thumbnails', 'Nintendo - SNES', 'Named_Boxarts', 'x.png'), where),
        { launcherId: 'retroarch', kind: 'covers' });
    assert.equal(downloadOwner(at('loose.png'), where), null);
    assert.equal(downloadOwner('/tmp/launchers-launcher-rpcs3-api-1.json', where), null);
    assert.equal(downloadOwner('covers/duckstation/x.png', where), null);
    assert.equal(downloadOwner(at('duckstation', 'x.png'), { coversRoot, retroarchRoot: null }).launcherId, 'duckstation');
});

test('every cover cache folder (art-origin\'s table) and every named special folder resolves to a launcher of the catalog', () => {
    for (const dir of Object.keys(CACHE_ORIGINS)) {
        const owner = downloadOwner(at(dir, 'x.png'), where);
        assert.ok(owner && catalogIds.has(owner.launcherId), `covers/${dir}/ → ${JSON.stringify(owner)}`);
    }
    for (const [dir, owner] of Object.entries(OTHER_DIRS)) {
        if (owner) assert.ok(catalogIds.has(owner.launcherId), `covers/${dir}/ → ${owner.launcherId}`);
    }
});

test('gameTdbOwnersOf — the descriptors\' GameTDB database → the emulator id', () => {
    const sources = {
        dolphin: { metadata: { gametdb: { db: 'wiitdb' } } },
        pcsx2: { metadata: { rdb: { system: 'Sony - PlayStation 2' } } },
        melonds: { metadata: { gametdb: { db: 'dstdb' } } },
        broken: null,
    };
    assert.deepEqual(gameTdbOwnersOf(sources), { wiitdb: 'dolphin', dstdb: 'melonds' });
    assert.deepEqual(gameTdbOwnersOf(undefined), {});
});
