'use strict';

// tools/user-guide/user-guide-webp-mux.js — the animated WebP container: the RIFF / VP8X / ANIM headers, each frame's ANMF header
// (halved offset, size − 1, duration, "do not blend"), the still image's chunks copied in with their padding, and the refusals.
// The image data itself is opaque to the writer, so made-up chunk payloads stand in for real encoder output.

const test = require('node:test');
const assert = require('node:assert/strict');
const { stillImageChunks, muxAnimatedWebp } = require('../../../tools/user-guide/user-guide-webp-mux.js');

function chunk(fourcc, payload) {
    const head = Buffer.alloc(8);
    head.write(fourcc, 0, 'ascii');
    head.writeUInt32LE(payload.length, 4);
    return Buffer.concat([head, payload, Buffer.alloc(payload.length % 2)]);
}

function still(...chunks) {
    const body = Buffer.concat([Buffer.from('WEBP'), ...chunks]);
    const head = Buffer.alloc(8);
    head.write('RIFF', 0, 'ascii');
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body]);
}

// The container's top-level chunks: [{ fourcc, payload }].
function readChunks(buf, from = 12) {
    const out = [];
    for (let at = from; at + 8 <= buf.length;) {
        const size = buf.readUInt32LE(at + 4);
        out.push({ fourcc: buf.toString('ascii', at, at + 4), payload: buf.subarray(at + 8, at + 8 + size) });
        at += 8 + size + (size % 2);
    }
    return out;
}

const u24 = (b, at) => b.readUIntLE(at, 3);

test('stillImageChunks: the VP8 chunk with its padding byte; ALPH marks alpha; VP8X and other chunks are dropped', () => {
    const vp8 = chunk('VP8 ', Buffer.from([1, 2, 3]));
    assert.deepEqual(stillImageChunks(still(vp8)), { data: vp8, alpha: false });
    const alph = chunk('ALPH', Buffer.from([9, 9]));
    const withAlpha = stillImageChunks(still(chunk('VP8X', Buffer.alloc(10)), alph, vp8, chunk('EXIF', Buffer.from([0]))));
    assert.deepEqual(withAlpha, { data: Buffer.concat([alph, vp8]), alpha: true });
    const vp8l = chunk('VP8L', Buffer.from([7, 7, 7, 7]));
    assert.deepEqual(stillImageChunks(still(vp8l)).data, vp8l);
});

test('stillImageChunks: refuses what is not a WebP image, or one without image data', () => {
    assert.throws(() => stillImageChunks(Buffer.from('GIF89a......')), /not a WebP/);
    assert.throws(() => stillImageChunks(still(chunk('EXIF', Buffer.from([0])))), /without image data/);
});

test('muxAnimatedWebp: RIFF size, VP8X (animation, canvas − 1), ANIM (loop), one ANMF per frame', () => {
    const a = chunk('VP8 ', Buffer.from([1, 2, 3]));
    const b = chunk('VP8 ', Buffer.from([4, 5, 6, 7]));
    const out = muxAnimatedWebp({
        width: 960, height: 540, loops: 0,
        frames: [{ x: 0, y: 0, w: 960, h: 540, ms: 1200, webp: still(a) }, { x: 442, y: 426, w: 77, h: 73, ms: 67, webp: still(b) }],
    });
    assert.equal(out.toString('ascii', 0, 4), 'RIFF');
    assert.equal(out.readUInt32LE(4), out.length - 8);
    assert.equal(out.toString('ascii', 8, 12), 'WEBP');
    const [vp8x, anim, f1, f2, ...rest] = readChunks(out);
    assert.equal(rest.length, 0);
    assert.equal(vp8x.fourcc, 'VP8X');
    assert.equal(vp8x.payload[0], 0b10); // animation, no alpha
    assert.deepEqual([u24(vp8x.payload, 4), u24(vp8x.payload, 7)], [959, 539]);
    assert.equal(anim.fourcc, 'ANIM');
    assert.equal(anim.payload.readUInt16LE(4), 0);
    assert.equal(f2.fourcc, 'ANMF');
    const p = f2.payload;
    assert.deepEqual([u24(p, 0), u24(p, 3), u24(p, 6), u24(p, 9), u24(p, 12), p[15]], [221, 213, 76, 72, 67, 0b10]);
    assert.deepEqual(p.subarray(16), b);
    assert.deepEqual(f1.payload.subarray(16), a); // the odd-length chunk keeps its padding byte
    assert.equal(u24(f1.payload, 12), 1200);
});

test('muxAnimatedWebp: a frame with alpha sets the VP8X alpha flag; an odd offset is refused', () => {
    const img = still(chunk('ALPH', Buffer.from([1])), chunk('VP8 ', Buffer.from([2, 2])));
    const out = muxAnimatedWebp({ width: 4, height: 4, frames: [{ x: 0, y: 0, w: 4, h: 4, ms: 100, webp: img }] });
    assert.equal(readChunks(out)[0].payload[0], 0b10010);
    assert.throws(() => muxAnimatedWebp({ width: 4, height: 4, frames: [{ x: 1, y: 0, w: 2, h: 2, ms: 1, webp: img }] }), /odd frame offset/);
});
