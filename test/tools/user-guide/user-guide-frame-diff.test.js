'use strict';

// tools/user-guide/user-guide-frame-diff.js — the clip recorder's frame arithmetic: the steady clock's owed frames, the frame durations
// (no drift from rounding), the changed rectangle (even offsets, identical → null) and the BGRA → RGBA cut.

const test = require('node:test');
const assert = require('node:assert/strict');
const { framesDue, frameDurations, changedRect, cropRgba } = require('../../../tools/user-guide/user-guide-frame-diff.js');

const W = 8;
const H = 6;
const frame = () => Buffer.alloc(W * H * 4);
const setPixel = (buf, x, y, bgra) => Buffer.from(bgra).copy(buf, (y * W + x) * 4);

test('framesDue: the first frame at once, then one per 1/fps, minus the ones written', () => {
    assert.equal(framesDue(0, 15, 0), 1);
    assert.equal(framesDue(66, 15, 1), 0);
    assert.equal(framesDue(67, 15, 1), 1);
    assert.equal(framesDue(1000, 15, 1), 15); // a stalled clock catches up in one go
    assert.equal(framesDue(500, 15, 20), 0); // never negative
});

test('frameDurations: rounded on the running total — the clip keeps its length', () => {
    const ms = frameDurations([1, 1, 1], 15);
    assert.deepEqual(ms, [67, 66, 67]);
    const long = frameDurations(Array(150).fill(1), 15);
    assert.equal(long.reduce((a, b) => a + b, 0), 10000);
    assert.deepEqual(frameDurations([18, 2], 15), [1200, 133]);
});

test('changedRect: no previous frame = the whole frame; identical frames = null', () => {
    assert.deepEqual(changedRect(null, frame(), W, H), { x: 0, y: 0, w: W, h: H });
    assert.equal(changedRect(frame(), frame(), W, H), null);
});

test('changedRect: the bounding box of the changed pixels, its corner moved to even x / y', () => {
    const a = frame();
    const b = frame();
    setPixel(b, 3, 5, [1, 2, 3, 255]);
    assert.deepEqual(changedRect(a, b, W, H), { x: 2, y: 4, w: 2, h: 2 });
    setPixel(b, 6, 1, [9, 9, 9, 255]);
    assert.deepEqual(changedRect(a, b, W, H), { x: 2, y: 0, w: 5, h: 6 });
});

test('changedRect: a buffer that is not 4-byte aligned is read correctly', () => {
    const b = frame();
    setPixel(b, 4, 2, [5, 5, 5, 255]);
    const shifted = Buffer.concat([Buffer.alloc(1), b]).subarray(1);
    assert.notEqual(shifted.byteOffset % 4, 0);
    assert.deepEqual(changedRect(frame(), shifted, W, H), { x: 4, y: 2, w: 1, h: 1 });
});

test('cropRgba: the rectangle, BGRA swapped to RGBA, alpha opaque', () => {
    const f = frame();
    setPixel(f, 2, 1, [10, 20, 30, 0]);
    setPixel(f, 3, 1, [40, 50, 60, 7]);
    const out = cropRgba(f, W, { x: 2, y: 1, w: 2, h: 1 });
    assert.deepEqual([...out], [30, 20, 10, 255, 60, 50, 40, 255]);
});
