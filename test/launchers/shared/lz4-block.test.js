'use strict';

// lib/launchers/shared/lz4-block.js — the LZ4 block decoder of the ZSO / CSO v2 blocks. Hand-encoded sequences (the format's spec:
// lz4/doc/lz4_Block_format.md) + a round trip through the fixtures' greedy compressor.

const test = require('node:test');
const assert = require('node:assert/strict');
const { lz4CompressBlock } = require('../../helpers/fixtures.js');
const { decodeLz4Block } = require('../../../lib/launchers/shared/lz4-block.js');

test('decodeLz4Block — literals, a match, an overlapping match (a run), the literal-only last sequence', () => {
    // "abcd" + match(offset 4, len 4) → "abcdabcd"; then "x" + match(offset 1, len 6) → "xxxxxxx"; then the literals "END"
    const block = Buffer.from([0x40, 0x61, 0x62, 0x63, 0x64, 0x04, 0x00, 0x12, 0x78, 0x01, 0x00, 0x30, 0x45, 0x4e, 0x44]);
    assert.equal(decodeLz4Block(block, 64).toString('latin1'), 'abcdabcdxxxxxxxEND');
});

test('decodeLz4Block — length bytes after a 15 nibble (literal 15 + 255 + 3; match 4 + 15 + 1)', () => {
    const lits = Buffer.alloc(273, 0x41);
    const block = Buffer.concat([Buffer.from([0xff, 255, 3]), lits, Buffer.from([0x01, 0x00, 0x01, 0x00])]);
    const out = decodeLz4Block(block, 1000);
    assert.equal(out.length, 273 + 20);
    assert.ok(out.every((b) => b === 0x41));
});

test('decodeLz4Block — stops at maxOut (a padded block), cutting the last copy like LZ4\'s partial decode', () => {
    const block = Buffer.from([0x1f, 0x41, 0x01, 0x00, 0xff, 0x00, 0x00, 0x00, 0x00]); // "A" + a 274-byte run, then padding
    const out = decodeLz4Block(block, 100);
    assert.equal(out.length, 100);
    assert.ok(out.every((b) => b === 0x41));
});

test('decodeLz4Block — malformed blocks give null: an offset before the start, offset 0, truncated literals / length / offset', () => {
    assert.equal(decodeLz4Block(Buffer.from([0x10, 0x41, 0x05, 0x00]), 64), null); // offset 5 > 1 byte out
    assert.equal(decodeLz4Block(Buffer.from([0x10, 0x41, 0x00, 0x00]), 64), null); // offset 0
    assert.equal(decodeLz4Block(Buffer.from([0x50, 0x41]), 64), null); // 5 literals promised, 1 there
    assert.equal(decodeLz4Block(Buffer.from([0xf0, 255]), 64), null); // the length never ends
    assert.equal(decodeLz4Block(Buffer.from([0x10, 0x41, 0x01]), 64), null); // half an offset
});

test('decodeLz4Block — a round trip of a real-looking sector (zeros, text, a repeated pattern)', () => {
    const sector = Buffer.alloc(2048);
    sector.write('\u0001CD001\u0001', 0, 'latin1');
    sector.write('PLAYSTATION'.repeat(12), 8, 'latin1');
    for (let i = 600; i < 1200; i++) sector[i] = i % 7;
    const packed = lz4CompressBlock(sector);
    assert.ok(packed.length < 600, `compressed to ${packed.length}`);
    assert.ok(decodeLz4Block(packed, 2048).equals(sector));
});
