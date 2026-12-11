'use strict';

// renderer/sidebar/sidebar-strip-scroll.js — the bottom strip's offset: the selection walks until the view's middle, then the tiles slide
// under it until the track's end is in view, then the selection walks on (and back the same way).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { stripScrollOffset } = requireRenderer('sidebar/sidebar-strip-scroll.js');

// A strip like the real one: portrait tiles 200 px, the selected one landscape 540 px, 16 px apart, a 1600 px view.
const VIEW = 1600, GAP = 16, PORTRAIT = 200, LANDSCAPE = 540;
function offsetAt(i, n) {
    const selStart = i * (PORTRAIT + GAP);
    const trackWidth = (n - 1) * (PORTRAIT + GAP) + LANDSCAPE;
    return stripScrollOffset(selStart, LANDSCAPE, VIEW, trackWidth);
}

test('the selection walks to the middle with the track still; then the track slides one tile per step; at the end the selection walks on', () => {
    const n = 20;
    const offsets = Array.from({ length: n }, (_, i) => offsetAt(i, n));
    const max = (n - 1) * (PORTRAIT + GAP) + LANDSCAPE - VIEW;
    // the first tiles: the selection's middle is left of the view's middle → no slide
    assert.deepEqual(offsets.slice(0, 3), [0, 0, 0]);
    // in the middle: the selected tile's middle sits on the view's middle, every step = one tile + gap
    for (let i = 4; i < 14; i++) {
        assert.equal(i * (PORTRAIT + GAP) + LANDSCAPE / 2 - offsets[i], VIEW / 2, `tile ${i} centred`);
        assert.equal(offsets[i] - offsets[i - 1], PORTRAIT + GAP);
    }
    // the last tiles: the track is at its end (the last tile's right edge on the view's), the selection walks on
    assert.equal(offsets[n - 1], max);
    assert.equal(offsets[n - 2], max);
    assert.ok(offsets.every((o, i) => i === 0 || o >= offsets[i - 1]), 'never back while stepping right');
});

test('a track narrower than the view never slides; the offset is a whole pixel', () => {
    for (let i = 0; i < 4; i++) assert.equal(offsetAt(i, 4), 0);
    assert.equal(stripScrollOffset(0, 0, VIEW, VIEW + 500), 0);
    assert.equal(stripScrollOffset(1000.4, 540, VIEW, 5000), 470);
    assert.ok(Number.isInteger(stripScrollOffset(1000.3, 539.9, 1599.7, 5000)));
});
