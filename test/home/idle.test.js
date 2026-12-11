'use strict';

// The pure idle-decision functions (`isIdle`, `resolveIdleFocus`) — renderer/home/idle.js; the motion's timing: attract-motion.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { isIdle, resolveIdleFocus } = requireRenderer('home/idle.js');

test('isIdle — the threshold time has not elapsed yet', () => {
    assert.equal(isIdle(1000, 1000 + 60_000, 180_000), false);
});

test('isIdle — has just crossed the threshold', () => {
    assert.equal(isIdle(1000, 1000 + 180_000, 180_000), true);
});

test('isIdle — expired long ago', () => {
    assert.equal(isIdle(1000, 1000 + 999_999, 180_000), true);
});

test('isIdle — a zero threshold is idle immediately', () => {
    assert.equal(isIdle(1000, 1000, 0), true);
});

// resolveIdleFocus — the screensaver only counts with a focused window, and
// from zero when focus returns (time spent in the background does not count).
test('resolveIdleFocus — no focus: not running, lastInputAt unchanged', () => {
    const r = resolveIdleFocus(false, true, 5000, 1000);
    assert.deepEqual(r, { run: false, hadFocus: false, lastInputAt: 1000 });
});

test('resolveIdleFocus — focus return (hadFocus false -> true): lastInputAt resets to now', () => {
    const r = resolveIdleFocus(true, false, 5000, 1000);
    assert.deepEqual(r, { run: true, hadFocus: true, lastInputAt: 5000 });
});

test('resolveIdleFocus — continuous focus: running, lastInputAt untouched', () => {
    const r = resolveIdleFocus(true, true, 5000, 1000);
    assert.deepEqual(r, { run: true, hadFocus: true, lastInputAt: 1000 });
});

test('resolveIdleFocus — time spent in the background does not exceed the threshold on return', () => {
    const bootAt = 1000;
    // 2 hours of play in the background, then back to the launcher:
    const backAt = bootAt + 2 * 60 * 60 * 1000;
    const r = resolveIdleFocus(true, false, backAt, bootAt);
    assert.equal(isIdle(r.lastInputAt, backAt, 180_000), false);
});
