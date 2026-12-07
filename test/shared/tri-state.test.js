'use strict';

// shared/tri-state.js — the per-game "default / on / off" vocabulary (main + renderer).

const test = require('node:test');
const assert = require('node:assert/strict');
const { TRI_STATE_MODES, triStateMode, triStateValue, nextTriState } = require('../../shared/tri-state.js');

test('triStateMode / triStateValue — the stored value ↔ the mode; no entry = default; an unknown mode → undefined', () => {
    assert.deepEqual(TRI_STATE_MODES, ['default', 'on', 'off']);
    assert.deepEqual([true, false, null, undefined, 'on'].map(triStateMode), ['on', 'off', 'default', 'default', 'default']);
    assert.deepEqual(TRI_STATE_MODES.map(triStateValue), [null, true, false]);
    assert.equal(triStateValue('maybe'), undefined);
    for (const m of TRI_STATE_MODES) assert.equal(triStateMode(triStateValue(m)), m);
});

test('nextTriState — the ✕ cycle default → on → off → default; an unknown mode → default', () => {
    assert.deepEqual(['default', 'on', 'off', 'x', null].map(nextTriState), ['on', 'off', 'default', 'default', 'default']);
});
