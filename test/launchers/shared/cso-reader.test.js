'use strict';

// lib/launchers/shared/cso-reader.js — CSO v1 / v2 and ZSO: every variant must decode byte-identically to the ISO it was built from
// (the builders: test/helpers/fixtures.js `buildFakeCso`; the formats: PPSSPP's / PCSX2's readers, maxcso's README_CSO.md).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../../helpers/fs.js');
const { buildFakeCso } = require('../../helpers/fixtures.js');
const { readCsoHeader, readCsoBlock, csoByteReader } = require('../../../lib/launchers/shared/cso-reader.js');

// 10 KiB of recognisable content (not a multiple of the block size: the last block is padded)
const ISO = Buffer.alloc(10 * 1024 + 300);
for (let i = 0; i < ISO.length; i++) ISO[i] = (i * 31 + (i >> 9)) % 251;
ISO.fill(0, 4096, 6144);

function open(buf) {
    const p = path.join(tmpDir('gl-cso-'), 'x.cso');
    fs.writeFileSync(p, buf);
    return fs.openSync(p, 'r');
}

function decodeAll(buf) {
    const fd = open(buf);
    try {
        const header = readCsoHeader(fd);
        assert.ok(header, 'header');
        return csoByteReader(fd, header)(0, ISO.length);
    } finally {
        fs.closeSync(fd);
    }
}

test('CSO v1 — deflate blocks and stored ones (bit 31), with and without index alignment', () => {
    assert.ok(decodeAll(buildFakeCso(ISO)).equals(ISO));
    assert.ok(decodeAll(buildFakeCso(ISO, { plainBlocks: [0, 3] })).equals(ISO));
    assert.ok(decodeAll(buildFakeCso(ISO, { shift: 4, plainBlocks: [1] })).equals(ISO));
    assert.ok(decodeAll(buildFakeCso(ISO, { blockSize: 4096 })).equals(ISO));
});

test('CSO v2 — bit 31 = LZ4, a block stored at the full block size is uncompressed, the rest deflate', () => {
    const cso = buildFakeCso(ISO, { version: 2, lz4Blocks: [0, 2, 4], plainBlocks: [1] });
    const index = (i) => cso.readUInt32LE(24 + i * 4);
    assert.deepEqual([0, 1, 2, 3, 4].map((i) => index(i) >>> 31), [1, 0, 1, 0, 1]); // the LZ4 blocks really are LZ4
    assert.equal((index(2) & 0x7fffffff) - (index(1) & 0x7fffffff), 2048); // block 1 stored at the full size
    assert.ok(decodeAll(cso).equals(ISO));
});

test('ZSO — LZ4 blocks and stored ones (bit 31), aligned', () => {
    assert.ok(decodeAll(buildFakeCso(ISO, { magic: 'ZISO' })).equals(ISO));
    assert.ok(decodeAll(buildFakeCso(ISO, { magic: 'ZISO', plainBlocks: [2], shift: 2 })).equals(ISO));
});

test('readCsoHeader — not a CSO, an unknown version, a zero / huge block size -> null', () => {
    const good = buildFakeCso(ISO);
    const variant = (fn) => { const b = Buffer.from(good); fn(b); return b; };
    for (const buf of [
        Buffer.from('not a compressed iso at all, but long enough'),
        variant((b) => { b[20] = 3; }), // CISO v3
        Buffer.from(buildFakeCso(ISO, { magic: 'ZISO', version: 2 })), // ZISO v2 does not exist
        variant((b) => b.writeUInt32LE(0, 16)),
        variant((b) => b.writeUInt32LE(64 * 1024 * 1024, 16)),
    ]) {
        const fd = open(buf);
        try {
            assert.equal(readCsoHeader(fd), null);
        } finally {
            fs.closeSync(fd);
        }
    }
});

test('readCsoBlock / the reader — a corrupt or out-of-range block gives null, never throws', () => {
    const buf = buildFakeCso(ISO);
    const fd0 = open(buf);
    const header = readCsoHeader(fd0);
    fs.closeSync(fd0);
    buf.fill(0xff, 24 + (header.numBlocks + 1) * 4); // every stored block is now garbage
    const fd = open(buf);
    try {
        assert.equal(readCsoBlock(fd, header, 0), null);
        assert.equal(readCsoBlock(fd, header, header.numBlocks), null);
        assert.equal(csoByteReader(fd, header)(2048, 16), null);
    } finally {
        fs.closeSync(fd);
    }
});
