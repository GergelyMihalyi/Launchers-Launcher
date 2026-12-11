'use strict';

// lib/launchers/melonds-rom-header.js — the NDS/DSi ROM header reader (gamecode, English title, 32×32 4bpp icon).
// The byte layout was verified on a REAL .nds ROM on the machine (hexdump AND rendering the decoded icon to PNG and checking
// it visually) — covered here with synthetic fixtures (test/helpers/fixtures.js `buildFakeNds`).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers/fs.js');
const { buildFakeZip, buildFakeNds, packBgr555 } = require('../helpers/fixtures.js');
const { findEndOfCentralDirectory, parseCentralDirectory } = require('../../lib/launchers/shared/zip-reader.js');
const {
    parseNdsHeader, decodeNdsIcon, extractNdsMetaFromBuffer, extractNdsMetaFromFile, extractNdsMetaFromZipEntry,
} = require('../../lib/launchers/melonds-rom-header.js');

test('parseNdsHeader — title @0x00, gamecode @0x0C, icon offset @0x68 (LE)', () => {
    const buf = buildFakeNds({ title: 'DRAGONBALLZ2', gamecode: 'A2SE', iconOffset: 0x102600 });
    assert.deepEqual(parseNdsHeader(buf), { title: 'DRAGONBALLZ2', gamecode: 'A2SE', iconOffset: 0x102600 });
});

test('parseNdsHeader — too short buffer / unrealistic icon offset -> null', () => {
    assert.equal(parseNdsHeader(Buffer.alloc(10)), null);
    const buf = Buffer.alloc(0x70);
    buf.writeUInt32LE(0, 0x68); // 0 = no offset
    assert.equal(parseNdsHeader(buf), null);
});

test('decodeNdsIcon — nibble order (low = left pixel) + tile layout (4x4, row-major)', () => {
    const palette = Buffer.alloc(0x20);
    // index 1 = red, index 2 = green (index 0 stays black/transparent per the GBATEK convention).
    palette.writeUInt16LE(packBgr555(31, 0, 0), 1 * 2);
    palette.writeUInt16LE(packBgr555(0, 31, 0), 2 * 2);

    const bitmap = Buffer.alloc(0x200);
    // First byte of the first tile (ty=0,tx=0): low nibble = pixel(0,0), high nibble = pixel(1,0).
    bitmap[0] = 0x21; // low=1 (red) -> (0,0); high=2 (green) -> (1,0)
    // The first byte of the last tile (ty=3,tx=3, byte 15*32=480) gives the tile's (24,24) corner.
    bitmap[480] = 0x12; // low=2 (green) -> (24,24); high=1 (red) -> (25,24)

    const decoded = decodeNdsIcon(bitmap, palette);
    assert.equal(decoded.width, 32);
    assert.equal(decoded.height, 32);
    const px = (x, y) => {
        const d = (y * 32 + x) * 4;
        return [decoded.pixels[d], decoded.pixels[d + 1], decoded.pixels[d + 2], decoded.pixels[d + 3]];
    };
    assert.deepEqual(px(0, 0), [255, 0, 0, 255]); // red
    assert.deepEqual(px(1, 0), [0, 255, 0, 255]); // green
    assert.deepEqual(px(2, 0), [0, 0, 0, 0]); // index 0 -> transparent
    assert.deepEqual(px(24, 24), [0, 255, 0, 255]); // corner of the last tile -> green
    assert.deepEqual(px(25, 24), [255, 0, 0, 255]); // -> red
});

test('decodeNdsIcon — too short bitmap/palette -> null, does not throw', () => {
    assert.equal(decodeNdsIcon(Buffer.alloc(10), Buffer.alloc(0x20)), null);
    assert.equal(decodeNdsIcon(Buffer.alloc(0x200), Buffer.alloc(5)), null);
});

test('extractNdsMetaFromBuffer / extractNdsMetaFromFile — header + English title (2 lines -> the publisher line dropped) + icon', () => {
    const buf = buildFakeNds({ title: 'FAKEGAME', gamecode: 'FAKE', englishTitle: 'Fake Game\nPublisher' });
    const meta = extractNdsMetaFromBuffer(buf);
    assert.equal(meta.header.gamecode, 'FAKE');
    assert.equal(meta.title, 'Fake Game');
    assert.ok(meta.icon);
    assert.equal(meta.icon.width, 32);

    const dir = tmpDir('gl-melonds-file-');
    const p = path.join(dir, 'game.nds');
    fs.writeFileSync(p, buf);
    const metaFromFile = extractNdsMetaFromFile(p);
    assert.equal(metaFromFile.header.gamecode, 'FAKE');
    assert.equal(metaFromFile.title, 'Fake Game');
});

test('extractNdsMetaFromBuffer — a 3-line banner keeps its subtitle (title / subtitle / publisher), 1 line stays', () => {
    const titleOf = (englishTitle) => extractNdsMetaFromBuffer(buildFakeNds({ title: 'X', gamecode: 'XXXX', englishTitle })).title;
    assert.equal(titleOf("Tony Hawk's\nDownhill Jam\nActivision"), "Tony Hawk's Downhill Jam");
    assert.equal(titleOf("Assassin's Creed\nUbisoft"), "Assassin's Creed");
    assert.equal(titleOf('Mario Kart DS'), 'Mario Kart DS');
});

test('extractNdsMetaFromFile — nonexistent file / too short content -> null, does not throw', () => {
    assert.equal(extractNdsMetaFromFile('/does/not/exist.nds'), null);
    const dir = tmpDir('gl-melonds-bad-');
    const p = path.join(dir, 'short.nds');
    fs.writeFileSync(p, Buffer.alloc(5));
    assert.equal(extractNdsMetaFromFile(p), null);
});

// In production the launcher froze when opening a network (NFS) ROM folder: both the zip
// listing AND the header extraction read the WHOLE (even 100+ MB) file with
// `fs.readFileSync`, TWICE per entry. This test packs a ROM padded with a LARGE (>1 MB),
// well-compressible "filler", and measures the total bytes passing through `fs.readSync` —
// it would catch a regression if someone restored whole-file reading.
test('extractNdsMetaFromZipEntry — does not read the whole file even for a large compressed entry (positioned prefix read)', () => {
    const dir = tmpDir('gl-melonds-bigzip-');
    const rom = buildFakeNds({ title: 'BIG GAME', gamecode: 'BIGG', englishTitle: 'Big Game' });
    // Random (incompressible) filler, so the zip REALLY stays large on disk too
    // (a homogeneous filler would shrink to a few KB under deflate, defeating the test's purpose).
    const filler = require('crypto').randomBytes(6 * 1024 * 1024);
    const bigRom = Buffer.concat([rom, filler]);
    const zipPath = path.join(dir, 'big.zip');
    fs.writeFileSync(zipPath, buildFakeZip([{ name: 'big.nds', data: bigRom, method: 8 }]));

    const zipBuf = fs.readFileSync(zipPath);
    const eocd = findEndOfCentralDirectory(zipBuf);
    const entries = parseCentralDirectory(zipBuf, eocd);
    const stat = fs.statSync(zipPath);
    assert.ok(stat.size > 1024 * 1024, 'the test fixture must actually be large');

    let totalRead = 0;
    const origReadSync = fs.readSync;
    fs.readSync = (...args) => {
        const n = origReadSync.apply(fs, args);
        totalRead += n;
        return n;
    };
    let meta;
    try {
        meta = extractNdsMetaFromZipEntry(zipPath, entries[0]);
    } finally {
        fs.readSync = origReadSync;
    }

    assert.equal(meta.header.gamecode, 'BIGG');
    assert.equal(meta.title, 'Big Game');
    assert.ok(meta.icon);
    assert.ok(totalRead < 1024 * 1024, `read too many bytes (${totalRead} / file size ${stat.size})`);
});
