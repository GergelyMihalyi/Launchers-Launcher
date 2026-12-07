'use strict';

// The pure helper of the poll loop (renderer/gamepad.js): the idle throttle. The pad reading (aggregatePad, the left stick as D-pad): test/controller/controller-read.test.js, the PS combos:
// test/controller/ps-combo.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('./helpers/renderer-env.js');
const { shouldThrottlePoll } = requireRenderer('gamepad.js');

test('shouldThrottlePoll — throttle after 2 s of idleness, fresh input / hidden window does not', () => {
    const now = 100000;
    // Fresh input (< 2 s) → no throttle.
    assert.equal(shouldThrottlePoll(false, now - 500, now, 2000), false);
    // Input older than 2 s, visible window → throttle.
    assert.equal(shouldThrottlePoll(false, now - 3000, now, 2000), true);
    // Hidden window (a game is running) → never throttle (the browser stops rAF).
    assert.equal(shouldThrottlePoll(true, now - 3000, now, 2000), false);
    // Exactly at the threshold → not yet.
    assert.equal(shouldThrottlePoll(false, now - 2000, now, 2000), false);
});
