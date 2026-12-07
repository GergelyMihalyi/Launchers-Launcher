'use strict';

// The pure helpers of the Start menu quick settings — renderer/home/quick-power.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { QP_ROWS, QP_SLEEP_STEPS, qpNext } = requireRenderer('home/quick-power.js');

test('qpNext — cycles, for an unknown value it lands on the first', () => {
    assert.equal(qpNext(QP_SLEEP_STEPS, 0), 30);
    assert.equal(qpNext(QP_SLEEP_STEPS, 90), 0);
    assert.equal(qpNext(QP_SLEEP_STEPS, 45), 0);
    assert.equal(qpNext([0, 1, 2], 2), 0);
});

test('QP_ROWS — shutdown/restart/sleep ask for arming, closing does not', () => {
    assert.deepEqual(QP_ROWS.map((r) => [r.id, r.armed]), [['poweroff', true], ['reboot', true], ['suspend', true], ['quit', false]]);
});
