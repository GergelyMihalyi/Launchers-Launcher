'use strict';

// lib/launchers/dolphin-disc.js — the Game ID + title of a GC/Wii disc image, per container format.
// The `.iso`/`.wbfs` layout follows a hexdump of a real "New Super Mario Bros: Arcadia" SMNP77.wbfs; the `.rvz`/`.wia` layout
// the real `dolphin-tool convert` output (a GC image and a real Wii ISO converted on the machine, 2026-12-05) — the `.gcz` too
// (`-f gcz`, its reader checked against that file); the `.ciso` follows Dolphin's CISOBlob source (no writer exists).

const test = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const { buildDiscHeader, buildFakeWbfs, buildFakeWia, buildFakeGcz, buildFakeDolphinCiso } = require('../helpers/fixtures.js');
const {
    DISC_META_READERS, parseDiscHeader, extractIsoDiscMeta, extractWbfsDiscMeta, extractWiaDiscMeta, extractGczDiscMeta,
    extractCisoDiscMeta, extractDiscMeta,
} = require('../../lib/launchers/dolphin-disc.js');

function writeTempFile(name, buf) {
    return writeFile(tmpDir('gl-dolphin-disc-'), name, buf);
}

const ARCADIA = { gameId: 'SMNP77', title: 'New Super Mario Bros: Arcadia', isWii: true };

test('parseDiscHeader — Wii magic / GC magic / neither (null)', () => {
    assert.deepEqual(parseDiscHeader(buildDiscHeader({ wii: true })), ARCADIA);
    assert.deepEqual(parseDiscHeader(buildDiscHeader({ gameId: 'GALE01', title: 'Super Smash Bros. Melee', wii: false })), {
        gameId: 'GALE01', title: 'Super Smash Bros. Melee', isWii: false,
    });
    const noMagic = Buffer.alloc(0x60);
    Buffer.from('XXXXXX', 'ascii').copy(noMagic, 0);
    assert.equal(parseDiscHeader(noMagic), null);
    assert.equal(parseDiscHeader(Buffer.alloc(10)), null); // too short
});

test('extractIsoDiscMeta — raw .iso/.gcm: the header at the start of the file', () => {
    const p = writeTempFile('game.iso', buildDiscHeader());
    assert.deepEqual(extractIsoDiscMeta(p), ARCADIA);
    assert.equal(extractIsoDiscMeta('/does/not/exist.iso'), null);
});

test('extractWbfsDiscMeta — the native disc header AFTER the WBFS header, at the hd_sector_size offset', () => {
    const p = writeTempFile('game.wbfs', buildFakeWbfs(buildDiscHeader()));
    assert.deepEqual(extractWbfsDiscMeta(p), ARCADIA);
});

test('extractWbfsDiscMeta — null for a missing WBFS magic or a bad file, does not throw', () => {
    const p = writeTempFile('bad.wbfs', Buffer.from('NOTWBFS!'));
    assert.equal(extractWbfsDiscMeta(p), null);
    assert.equal(extractWbfsDiscMeta('/does/not/exist.wbfs'), null);
});

test('extractWiaDiscMeta — RVZ and WIA: the uncompressed disc header in header 2, at 0x58', () => {
    const rvz = writeTempFile('game.rvz', buildFakeWia(buildDiscHeader()));
    assert.deepEqual(extractWiaDiscMeta(rvz), ARCADIA);
    const gc = buildDiscHeader({ gameId: 'GZLP01', title: 'The Legend of Zelda: The Wind Waker', wii: false });
    const wia = writeTempFile('game.wia', buildFakeWia(gc, { magic: 'WIA\x01', discType: 1 }));
    assert.deepEqual(extractWiaDiscMeta(wia), { gameId: 'GZLP01', title: 'The Legend of Zelda: The Wind Waker', isWii: false });
});

test('extractWiaDiscMeta — null for a wrong magic, a truncated file or a missing file, does not throw', () => {
    assert.equal(extractWiaDiscMeta(writeTempFile('x.rvz', buildFakeWia(buildDiscHeader(), { magic: 'RVZ\x02' }))), null);
    assert.equal(extractWiaDiscMeta(writeTempFile('short.rvz', Buffer.from('RVZ\x01short', 'latin1'))), null);
    assert.equal(extractWiaDiscMeta(writeTempFile('fake.rvz', Buffer.from('not a real rvz'))), null);
    assert.equal(extractWiaDiscMeta('/does/not/exist.rvz'), null);
});

test('extractGczDiscMeta — block 0 inflated (zlib with its header) or stored (pointer top bit); one or more blocks', () => {
    const disc = Buffer.concat([buildDiscHeader({ gameId: 'GALE01', title: 'Super Smash Bros. Melee', wii: false }), Buffer.alloc(0x9000, 7)]);
    const melee = { gameId: 'GALE01', title: 'Super Smash Bros. Melee', isWii: false };
    assert.deepEqual(extractGczDiscMeta(writeTempFile('a.gcz', buildFakeGcz(disc))), melee); // 3 blocks of 16 KiB
    assert.deepEqual(extractGczDiscMeta(writeTempFile('b.gcz', buildFakeGcz(disc, { storeFirst: true }))), melee);
    assert.deepEqual(extractGczDiscMeta(writeTempFile('c.gcz', buildFakeGcz(buildDiscHeader(), { blockSize: 0x8000 }))), ARCADIA); // 1 block
});

test('extractGczDiscMeta — null for a wrong magic, a corrupt block, a truncated or missing file, does not throw', () => {
    const good = buildFakeGcz(buildDiscHeader());
    const corrupt = Buffer.from(good);
    corrupt.fill(0xff, 32 + 12); // the zlib stream of block 0
    assert.equal(extractGczDiscMeta(writeTempFile('bad.gcz', corrupt)), null);
    assert.equal(extractGczDiscMeta(writeTempFile('short.gcz', good.subarray(0, 40))), null);
    assert.equal(extractGczDiscMeta(writeTempFile('wrong.gcz', buildFakeWia(buildDiscHeader()))), null);
    assert.equal(extractGczDiscMeta('/does/not/exist.gcz'), null);
});

test('extractCisoDiscMeta — the disc header right after the 0x8000-byte header; a missing block 0 / wrong magic -> null', () => {
    const ciso = buildFakeDolphinCiso(buildDiscHeader());
    assert.deepEqual(extractCisoDiscMeta(writeTempFile('a.ciso', ciso)), ARCADIA);
    const noBlock0 = Buffer.from(ciso);
    noBlock0[8] = 0;
    assert.equal(extractCisoDiscMeta(writeTempFile('b.ciso', noBlock0)), null);
    assert.equal(extractCisoDiscMeta(writeTempFile('c.ciso', buildFakeGcz(buildDiscHeader()))), null);
    assert.equal(extractCisoDiscMeta('/does/not/exist.ciso'), null);
});

test('extractDiscMeta — dispatches by extension through DISC_META_READERS; an unknown extension -> null', () => {
    assert.deepEqual(Object.keys(DISC_META_READERS).sort(), ['.ciso', '.gcm', '.gcz', '.iso', '.rvz', '.wbfs', '.wia']);
    const rvz = writeTempFile('game.rvz', buildFakeWia(buildDiscHeader()));
    assert.deepEqual(extractDiscMeta(rvz, '.rvz'), ARCADIA);
    assert.equal(extractDiscMeta(rvz, '.wad'), null);
});
