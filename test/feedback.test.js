'use strict';

// `normalizeFeedback()` of renderer/feedback.js — fills the raw (IPC / config) feedback object
// into a complete, typed state. `sound`/`rumble`/`motion` default ON, `contrast`
// default OFF. All three load sites in renderer/ipc/pref-pushes.js call it.
// `createIdleTimer()` — the re-armable one-shot that suspends the sound's AudioContext after a silence. `rumble()` — one pad;
// `feedback()` rumbles only the pad in use (`setRumblePad`).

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

function fakePads(t) {
    const played = [];
    const pad = (index, connected = true) => ({
        index, connected,
        vibrationActuator: { playEffect: (type, spec) => { played.push({ index, type, duration: spec.duration }); return Promise.resolve(); } },
    });
    const saved = globalThis.navigator.getGamepads;
    globalThis.navigator.getGamepads = () => [pad(0), null, pad(2), pad(3, false)];
    t.after(() => { globalThis.navigator.getGamepads = saved; });
    return played;
}

test('rumble — only the connected pad of `padIndex`', (t) => {
    const { rumble } = requireRenderer('feedback.js');
    const played = fakePads(t);
    rumble('identify', 2);
    assert.deepEqual(played, [{ index: 2, type: 'dual-rumble', duration: 350 }]);
    played.length = 0;
    rumble('nav', 3);
    rumble('nav', 1);
    rumble(/** @type {any} */ ('nope'), 0);
    assert.deepEqual(played, [], 'a disconnected / missing pad, an unknown effect: nothing');
});

test('feedback — rumbles the pad in use (setRumblePad) alone, none while there is none', async (t) => {
    const { feedback, setRumblePad } = requireRenderer('feedback.js');
    const played = fakePads(t);
    t.after(() => setRumblePad(null));
    setRumblePad(2);
    feedback('nav');
    assert.deepEqual(played.map((p) => p.index), [2], 'not every connected pad');
    played.length = 0;
    await new Promise((resolve) => { setTimeout(resolve, 60); }); // past the 55 ms feedback throttle
    setRumblePad(null);
    feedback('nav');
    assert.deepEqual(played, []);
});
