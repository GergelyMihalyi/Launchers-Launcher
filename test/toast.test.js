'use strict';

// Tests of renderer/toast.js — the pure toast queue insert + the startup notice after the splash — `node --test`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('./helpers/renderer-env.js');
const { enqueueToast, showStatusAfterSplash } = requireRenderer('toast.js');

// (first: it needs an idle toast slot — the splash test below leaves a real timer running)
test('showStatus — an `overIdle` toast (a suspend warning) is marked to paint above the screensaver; a plain one is not', (t) => {
    const { showStatus } = requireRenderer('toast.js');
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const status = globalThis.document.getElementById('status');
    showStatus('SLEEPING SOON', true, { overIdle: true });
    assert.equal(status.textContent, 'SLEEPING SOON');
    assert.match(status.className, /\bover-idle\b/);
    for (let i = 0; i < 4; i++) t.mock.timers.tick(5000);
    showStatus('PLAIN');
    assert.equal(status.textContent, 'PLAIN');
    assert.doesNotMatch(status.className, /over-idle/);
    for (let i = 0; i < 4; i++) t.mock.timers.tick(5000); // the slot is free again for the next test
    status.textContent = '';
});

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

// A startup notice (renderer/home/*-toast.js): the splash (#bootSplash) covers the toast layer.
test('showStatusAfterSplash — waits while the startup splash is up, shows once it is gone; a stuck splash does not swallow it', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const doc = globalThis.document;
    const savedGet = doc.getElementById;
    const status = savedGet.call(doc, 'status');
    let splashUp = true;
    doc.getElementById = (id) => (id === 'bootSplash' ? (splashUp ? {} : null) : savedGet.call(doc, id));
    t.after(() => { doc.getElementById = savedGet; });

    showStatusAfterSplash('AFTER THE SPLASH', true);
    t.mock.timers.tick(2000);
    assert.equal(status.textContent, '', 'not shown under the splash');
    splashUp = false;
    t.mock.timers.tick(500);
    assert.equal(status.textContent, 'AFTER THE SPLASH');
    assert.match(status.className, /visible error/);

    splashUp = true; // stuck
    showStatusAfterSplash('STUCK SPLASH');
    // one poll per tick: a timer set inside a mocked tick counts from the END of that tick
    for (let i = 0; i < 39; i++) t.mock.timers.tick(500);
    assert.notEqual(status.textContent, 'STUCK SPLASH');
    t.mock.timers.tick(500);
    assert.equal(status.textContent, 'STUCK SPLASH', 'shown anyway after 20 s');
});
