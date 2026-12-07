'use strict';

// `normalizeFeedback()` of renderer/feedback.js — fills the raw (IPC / config) feedback object
// into a complete, typed state. `sound`/`rumble`/`motion` default ON, `contrast`
// default OFF. All three load sites in renderer/ipc.js call it.
// `createIdleTimer()` — the re-armable one-shot that suspends the sound's AudioContext after a silence.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('./helpers/renderer-env.js');
const { normalizeFeedback, createIdleTimer } = requireRenderer('feedback.js');

const DEF = { sound: true, rumble: true, motion: true, contrast: false, slowRepeat: false, screenReader: false };

test('normalizeFeedback — missing/null input: sound/rumble/motion ON, contrast OFF', () => {
    assert.deepEqual(normalizeFeedback(), DEF);
    assert.deepEqual(normalizeFeedback(null), DEF);
    assert.deepEqual(normalizeFeedback({}), DEF);
});

test('normalizeFeedback — only an explicit false turns it off (sound/rumble/motion)', () => {
    assert.deepEqual(normalizeFeedback({ sound: false }),
        { ...DEF, sound: false });
    assert.deepEqual(normalizeFeedback({ motion: false, rumble: false }),
        { ...DEF, rumble: false, motion: false });
});

test('normalizeFeedback — contrast turns on only for an explicit true', () => {
    assert.equal(normalizeFeedback({ contrast: true }).contrast, true);
    assert.equal(normalizeFeedback({ contrast: 1 }).contrast, false);
    assert.equal(normalizeFeedback({ contrast: 'yes' }).contrast, false);
});

test('normalizeFeedback — slowRepeat / screenReader only for an explicit true (D1)', () => {
    assert.equal(normalizeFeedback({ slowRepeat: true }).slowRepeat, true);
    assert.equal(normalizeFeedback({ screenReader: true }).screenReader, true);
    assert.equal(normalizeFeedback({ slowRepeat: 1, screenReader: 'on' }).slowRepeat, false);
});

// Fake timers: `pending` holds the live callbacks by id.
function fakeTimers() {
    const pending = new Map();
    let next = 1;
    return {
        pending,
        delays: [],
        set(fn, ms) { const id = next++; pending.set(id, fn); this.delays.push(ms); return id; },
        clear(id) { pending.delete(id); },
        runAll() { const fns = [...pending.values()]; pending.clear(); for (const fn of fns) fn(); },
    };
}

test('createIdleTimer — fires once, idleMs after the touch, not before', () => {
    const timers = fakeTimers();
    let fired = 0;
    const touch = createIdleTimer(() => { fired++; }, 4000, timers);
    assert.equal(timers.pending.size, 0, 'nothing is armed before the first touch');
    touch();
    assert.equal(fired, 0);
    assert.deepEqual(timers.delays, [4000]);
    timers.runAll();
    assert.equal(fired, 1);
    assert.equal(timers.pending.size, 0);
});

test('createIdleTimer — every touch postpones it: only the last one stays armed', () => {
    const timers = fakeTimers();
    let fired = 0;
    const touch = createIdleTimer(() => { fired++; }, 4000, timers);
    touch(); touch(); touch();
    assert.equal(timers.pending.size, 1, 'the earlier timers are cleared');
    timers.runAll();
    assert.equal(fired, 1);
});

test('createIdleTimer — re-arms after it has fired (the next silence suspends again)', () => {
    const timers = fakeTimers();
    let fired = 0;
    const touch = createIdleTimer(() => { fired++; }, 4000, timers);
    touch(); timers.runAll();
    touch(); timers.runAll();
    assert.equal(fired, 2);
});
