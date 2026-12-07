'use strict';

// Tests of the pure toast queue insert of renderer/toast.js — `node --test`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('./helpers/renderer-env.js');
const { enqueueToast } = requireRenderer('toast.js');

test('enqueueToast — the same text (waiting in the queue or currently visible) is not added again', () => {
    const q = [{ msg: 'A', isError: false }];
    assert.equal(enqueueToast(q, { msg: 'A', isError: false }, null, 4), q);
    assert.equal(enqueueToast(q, { msg: 'B', isError: false }, 'B', 4), q); // visible right now
    assert.deepEqual(enqueueToast(q, { msg: 'B', isError: false }, null, 4).map((x) => x.msg), ['A', 'B']);
});

test('enqueueToast — on overflow the non-error toast drops out first; only if all are errors, the oldest', () => {
    const e = (msg) => ({ msg, isError: true });
    const i = (msg) => ({ msg, isError: false });
    // [error, info, info] + new info (max 3): the oldest INFO drops out, the error stays
    assert.deepEqual(enqueueToast([e('E1'), i('I1'), i('I2')], i('I3'), null, 3).map((x) => x.msg), ['E1', 'I2', 'I3']);
    // all errors: the oldest error drops out
    assert.deepEqual(enqueueToast([e('E1'), e('E2'), e('E3')], e('E4'), null, 3).map((x) => x.msg), ['E2', 'E3', 'E4']);
    // all errors, a new info does NOT push an error out of a full queue (the new info is dropped)
    assert.deepEqual(enqueueToast([e('E1'), e('E2')], i('I1'), null, 2).map((x) => x.msg), ['E1', 'E2']);
});
