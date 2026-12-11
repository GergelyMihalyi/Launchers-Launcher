'use strict';

// Tests of renderer/controller/overlay-lifecycle.js — `createOverlay`, the shared lifecycle of the controller-driven popups (a fresh own
// edge state on open, `.visible`, the parent's `syncEdge` on close).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { BTN } = requireRenderer('controller/controller-edge.js');

test('createOverlay — open: flag + fresh entry state + onOpen with arguments; a second open is a no-op', () => {
    const { createOverlay } = requireRenderer('controller/overlay-lifecycle.js');
    const opened = [];
    const ov = createOverlay({ elementId: 'missing', enterStates: { cross: true }, onOpen: (...a) => opened.push(a) });
    assert.equal(ov.isOpen(), false);
    ov.states.cross = false; // leftover of an earlier session
    assert.equal(ov.open('x', 2), true);
    assert.equal(ov.isOpen(), true);
    assert.deepEqual(ov.states, { cross: true });
    assert.deepEqual(opened, [['x', 2]]);
    assert.equal(ov.open('y'), false);
    assert.equal(opened.length, 1);
});

test('createOverlay — enterStates as a function of the arguments of open()', () => {
    const { createOverlay } = requireRenderer('controller/overlay-lifecycle.js');
    const ov = createOverlay({ elementId: 'missing', enterStates: (rerun) => (rerun ? { cross: true } : {}) });
    ov.open(true);
    assert.deepEqual(ov.states, { cross: true });
    ov.reset();
    ov.open(false);
    assert.deepEqual(ov.states, {});
});

test('createOverlay — close(gp): syncEdge of the PARENT state to the given buttons, onClose; without gp no sync', () => {
    const { createOverlay } = requireRenderer('controller/overlay-lifecycle.js');
    const parent = { cross: false, ps: false };
    const closed = [];
    const ov = createOverlay({
        elementId: 'missing',
        syncOnClose: () => ({ states: parent, keys: ['cross', 'ps'] }),
        onClose: () => closed.push(true),
    });
    ov.open();
    const buttons = [];
    buttons[BTN.cross] = { pressed: true };
    assert.equal(ov.close({ buttons, axes: [] }), true);
    assert.deepEqual(parent, { cross: true, ps: false }, 'the ✕ still held is "pressed" in the parent');
    assert.equal(closed.length, 1);
    assert.equal(ov.close(), false, 'already closed → no-op');

    parent.cross = false;
    ov.open();
    ov.close();
    assert.deepEqual(parent, { cross: false, ps: false }, 'without gp no sync');
});

test('createOverlay — syncOnClose states:null → skipped; reset() closes without callbacks', () => {
    const { createOverlay } = requireRenderer('controller/overlay-lifecycle.js');
    let onCloseCalls = 0;
    const ov = createOverlay({ elementId: 'missing', syncOnClose: () => ({ states: null, keys: ['cross'] }), onClose: () => { onCloseCalls += 1; } });
    ov.open();
    assert.equal(ov.close({ buttons: [], axes: [] }), true);
    ov.open();
    ov.reset();
    assert.equal(ov.isOpen(), false);
    assert.equal(onCloseCalls, 1);
});
