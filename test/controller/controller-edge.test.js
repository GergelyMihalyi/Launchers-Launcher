'use strict';

// Tests of the button primitives of renderer/controller/controller-edge.js (BTN, edge triggers, stepIndex, navList) — `node --test`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { edge, edgeRepeat, stepIndex, navList, REPEAT_DELAY_MS, REPEAT_INTERVAL_MS, edgePressed, syncEdge, BTN } = requireRenderer('controller/controller-edge.js');

// A minimal "aggregated pad" for the button indexes: only the given indexes are `pressed: true`.
function padWith(...indices) {
    const buttons = [];
    for (let i = 0; i <= 16; i++) buttons[i] = { pressed: indices.includes(i) };
    return { buttons, axes: [0, 0] };
}

test('edge — onPress runs only at the moment of the press (does not repeat)', () => {
    const st = {};
    let n = 0;
    edge(st, 'x', true, () => n++);   // press -> runs
    edge(st, 'x', true, () => n++);   // held -> does not run
    edge(st, 'x', false, () => n++);  // release -> does not run
    edge(st, 'x', true, () => n++);   // press again -> runs
    assert.equal(n, 2);
});

test('edgePressed — the "cancel" pseudo-key = Circle OR PS', () => {
    assert.equal(edgePressed(padWith(BTN.circle), 'cancel'), true);
    assert.equal(edgePressed(padWith(BTN.ps), 'cancel'), true);
    assert.equal(edgePressed(padWith(BTN.cross), 'cancel'), false);
    assert.equal(edgePressed(padWith(BTN.cross), 'cross'), true);
    assert.equal(edgePressed(padWith(), 'triangle'), false);
});

test('syncEdge — sets the given keys to the current physical state of the pad', () => {
    const st = { cross: false, ps: true, triangle: true };
    syncEdge(st, padWith(BTN.cross), ['cross', 'ps', 'triangle']);
    assert.deepEqual(st, { cross: true, ps: false, triangle: false });
});

// --- edgeRepeat / stepIndex / navList ---

test('edgeRepeat — first press immediately (repeated=false), no repeat before the delay', () => {
    const st = {};
    const calls = [];
    edgeRepeat(st, 'down', true, (rep) => calls.push(rep), { now: 1000 });
    edgeRepeat(st, 'down', true, (rep) => calls.push(rep), { now: 1000 + REPEAT_DELAY_MS - 1 });
    assert.deepEqual(calls, [false]);
});

test('edgeRepeat — after the delay repeated=true, then per interval', () => {
    const st = {};
    const calls = [];
    const f = (rep) => calls.push(rep);
    edgeRepeat(st, 'down', true, f, { now: 0 });
    edgeRepeat(st, 'down', true, f, { now: REPEAT_DELAY_MS });                                   // 1st repeat
    edgeRepeat(st, 'down', true, f, { now: REPEAT_DELAY_MS + REPEAT_INTERVAL_MS - 1 });          // not yet
    edgeRepeat(st, 'down', true, f, { now: REPEAT_DELAY_MS + REPEAT_INTERVAL_MS });              // 2nd repeat
    assert.deepEqual(calls, [false, true, true]);
});

test('edgeRepeat — custom delay/interval option', () => {
    const st = {};
    let n = 0;
    edgeRepeat(st, 'k', true, () => n++, { now: 0, delay: 100, interval: 170 });
    edgeRepeat(st, 'k', true, () => n++, { now: 100, delay: 100, interval: 170 });   // repeat
    edgeRepeat(st, 'k', true, () => n++, { now: 269, delay: 100, interval: 170 });   // not yet
    edgeRepeat(st, 'k', true, () => n++, { now: 270, delay: 100, interval: 170 });   // repeat
    assert.equal(n, 3);
});

test('edgeRepeat — no catch-up after a slow frame (at most one firing per poll)', () => {
    const st = {};
    let n = 0;
    edgeRepeat(st, 'k', true, () => n++, { now: 0 });
    edgeRepeat(st, 'k', true, () => n++, { now: 5000 });   // a huge gap -> a single repeat
    edgeRepeat(st, 'k', true, () => n++, { now: 5001 });   // the next time computed from now
    assert.equal(n, 2);
});

test('edgeRepeat — release resets it (first press again, with the delay)', () => {
    const st = {};
    const calls = [];
    const f = (rep) => calls.push(rep);
    edgeRepeat(st, 'k', true, f, { now: 0 });
    edgeRepeat(st, 'k', true, f, { now: REPEAT_DELAY_MS });
    edgeRepeat(st, 'k', false, f, { now: REPEAT_DELAY_MS + 10 });
    edgeRepeat(st, 'k', true, f, { now: REPEAT_DELAY_MS + 20 });                     // new first press
    edgeRepeat(st, 'k', true, f, { now: REPEAT_DELAY_MS + 21 });                     // nothing before the delay
    assert.deepEqual(calls, [false, true, false]);
    assert.equal(st.k, true);
});

test('edgeRepeat — a new states object resets the timer; a syncEdge-d (true, timer-less) key starts without an immediate firing', () => {
    let st = {};
    let n = 0;
    edgeRepeat(st, 'k', true, () => n++, { now: 0 });
    st = { k: true };                                                                // e.g. set by syncEdge
    edgeRepeat(st, 'k', true, () => n++, { now: 10_000 });                           // no timer -> just records it
    assert.equal(n, 1);
    edgeRepeat(st, 'k', true, () => n++, { now: 10_000 + REPEAT_DELAY_MS });         // repeats after the delay
    assert.equal(n, 2);
});

test('edgeRepeat — onPress does not run twice in any poll, independent per key', () => {
    const st = {};
    const a = [];
    const b = [];
    edgeRepeat(st, 'up', true, (r) => a.push(r), { now: 0 });
    edgeRepeat(st, 'down', true, (r) => b.push(r), { now: 100 });
    edgeRepeat(st, 'up', true, (r) => a.push(r), { now: REPEAT_DELAY_MS });          // up repeats
    edgeRepeat(st, 'down', true, (r) => b.push(r), { now: REPEAT_DELAY_MS });        // down: nothing until 100+delay
    assert.deepEqual(a, [false, true]);
    assert.deepEqual(b, [false]);
});

test('stepIndex — wraps around on a fresh press, on a repeat it stops at the end/start of the list', () => {
    assert.equal(stepIndex(2, 1, 3, false), 0);
    assert.equal(stepIndex(0, -1, 3, false), 2);
    assert.equal(stepIndex(1, 1, 3, false), 2);
    assert.equal(stepIndex(2, 1, 3, true), 2);
    assert.equal(stepIndex(0, -1, 3, true), 0);
    assert.equal(stepIndex(1, 1, 3, true), 2);
    assert.equal(stepIndex(5, 1, 0, false), 0);   // empty list
    assert.equal(stepIndex(5, 1, 0, true), 0);
});

test('navList — ▲▼ repeats while held (move(d, repeated)), only ✕/○ stays edge; a repeat sounds, it does not rumble', (t) => {
    const calls = [];
    // The real feedback.js underneath (sound + rumble on by default): its AudioContext and the pad's actuator are the spies. Mocked
    // timers: a sound arms feedback.js's 4 s idle-suspend timer, which would keep the test process alive.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const blips = [];
    const rumbles = [];
    globalThis.AudioContext = function () {
        return {
            state: 'running', currentTime: 0, destination: {}, suspend: () => Promise.resolve(),
            createOscillator: () => ({ type: '', frequency: { setValueAtTime: (f) => blips.push(f) }, connect: (g) => g, start() {}, stop() {} }),
            createGain: () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (d) => d }),
        };
    };
    navigator.getGamepads = () => [{ index: 0, connected: true, vibrationActuator: { playEffect: (_type, spec) => { rumbles.push(spec); return Promise.resolve(); } } }];
    const { setRumblePad } = requireRenderer('feedback.js');
    setRumblePad(0); // the pad in use (gamepad.js does this from `trackActivePad`)
    try {
        const st = {};
        let selected = 0;
        const cfg = { count: 3, move: (d, rep) => calls.push([d, rep]), onSelect: () => selected++, onBack: () => {} };
        const t0 = performance.now();
        const realNow = performance.now;
        let now = t0;
        performance.now = () => now;
        try {
            navList(padWith(BTN.down), st, cfg);                                     // first press
            now = t0 + REPEAT_DELAY_MS;
            navList(padWith(BTN.down, BTN.cross), st, cfg);                          // repeat + fresh ✕ press (its blip falls in the throttle)
            now = t0 + REPEAT_DELAY_MS + REPEAT_INTERVAL_MS;
            navList(padWith(BTN.down, BTN.cross), st, cfg);                          // repeat, ✕ does NOT repeat
        } finally { performance.now = realNow; }
        assert.deepEqual(calls, [[1, false], [1, true], [1, true]]);
        assert.equal(selected, 1);
        assert.equal(blips.length, 3);                                               // the press + both repeats sound
        assert.equal(rumbles.length, 1);                                             // only the fresh press rumbles
    } finally { navigator.getGamepads = () => []; setRumblePad(null); }
});

// --- edgeHold (the Games panel's "✕ short = launch, held = details") ---
test('edgeHold — short press: the tap runs on RELEASE, without hold', () => {
    const { edgeHold } = requireRenderer('controller/controller-edge.js');
    const st = {};
    const calls = [];
    const tap = () => calls.push('tap');
    const hold = () => { calls.push('hold'); };
    edgeHold(st, 'cross', true, { onTap: tap, onHold: hold, now: 0, holdMs: 500 });
    edgeHold(st, 'cross', true, { onTap: tap, onHold: hold, now: 200, holdMs: 500 });
    assert.deepEqual(calls, []);
    edgeHold(st, 'cross', false, { onTap: tap, onHold: hold, now: 300, holdMs: 500 });
    assert.deepEqual(calls, ['tap']);
});

test('edgeHold — hold: the hold runs ONCE, no tap after the release', () => {
    const { edgeHold } = requireRenderer('controller/controller-edge.js');
    const st = {};
    const calls = [];
    const tap = () => calls.push('tap');
    const hold = () => { calls.push('hold'); };
    for (const now of [0, 300, 600, 900]) edgeHold(st, 'cross', true, { onTap: tap, onHold: hold, now, holdMs: 500 });
    edgeHold(st, 'cross', false, { onTap: tap, onHold: hold, now: 1000, holdMs: 500 });
    assert.deepEqual(calls, ['hold']);
});

test('edgeHold — releasing a button still held at entry is not a tap', () => {
    const { edgeHold } = requireRenderer('controller/controller-edge.js');
    const st = { cross: true };
    const calls = [];
    edgeHold(st, 'cross', true, { onTap: () => calls.push('tap'), onHold: () => calls.push('hold'), now: 0, holdMs: 500 });
    edgeHold(st, 'cross', true, { onTap: () => calls.push('tap'), onHold: () => calls.push('hold'), now: 900, holdMs: 500 });
    edgeHold(st, 'cross', false, { onTap: () => calls.push('tap'), onHold: () => calls.push('hold'), now: 1000, holdMs: 500 });
    assert.deepEqual(calls, []);
    assert.equal(st.cross, false);
});

test('edgeHold — if onHold returns false, the press runs as a short press (on release)', () => {
    const { edgeHold } = requireRenderer('controller/controller-edge.js');
    const st = {};
    const calls = [];
    const tap = () => calls.push('tap');
    const hold = () => { calls.push('hold?'); return false; };
    for (const now of [0, 600, 900]) edgeHold(st, 'cross', true, { onTap: tap, onHold: hold, now, holdMs: 500 });
    edgeHold(st, 'cross', false, { onTap: tap, onHold: hold, now: 1000, holdMs: 500 });
    assert.deepEqual(calls, ['hold?', 'tap'], 'the declined hold asks only once');
});

test('edgeRepeat — setRepeatScale: the delay and the pace are scaled too (D1 "slow repeat")', () => {
    const { edgeRepeat, setRepeatScale } = requireRenderer('controller/controller-edge.js');
    const st = {};
    const hits = [];
    setRepeatScale(2);
    try {
        edgeRepeat(st, 'down', true, (r) => hits.push(r), { now: 0, delay: 100, interval: 50 });
        edgeRepeat(st, 'down', true, (r) => hits.push(r), { now: 150, delay: 100, interval: 50 }); // < 200: not yet
        edgeRepeat(st, 'down', true, (r) => hits.push(r), { now: 200, delay: 100, interval: 50 }); // 2×100
        edgeRepeat(st, 'down', true, (r) => hits.push(r), { now: 260, delay: 100, interval: 50 }); // < 200+100
        edgeRepeat(st, 'down', true, (r) => hits.push(r), { now: 300, delay: 100, interval: 50 }); // 2×50
        assert.deepEqual(hits, [false, true, true]);
    } finally {
        setRepeatScale(1);
    }
});

// --- edgeRepeat acceleration (backlog F11) ---

// Holds `key` from `from` to `to` ms with a poll every millisecond; returns the times the REPEATS fired (onPress(true)).
function holdRepeatTimes(st, key, from, to, opts) {
    const times = [];
    for (let now = from; now <= to; now++) edgeRepeat(st, key, true, (rep) => { if (rep) times.push(now); }, { ...opts, now });
    return times;
}
const gapsOf = (times) => times.slice(1).map((t, i) => t - times[i]);

test('edgeRepeat — acceleration: after REPEAT_ACCEL_AFTER repeats the interval shrinks by REPEAT_ACCEL_SCALE', () => {
    const { REPEAT_ACCEL_AFTER, REPEAT_ACCEL_SCALE } = requireRenderer('controller/controller-edge.js');
    const opts = { delay: 100, interval: 50 };
    const times = holdRepeatTimes({}, 'down', 0, 100 + 50 * REPEAT_ACCEL_AFTER + 200, opts);
    assert.equal(times[0], 100, 'the first repeat after the delay');
    const gaps = gapsOf(times);
    const fast = Math.ceil(50 * REPEAT_ACCEL_SCALE);
    assert.deepEqual(gaps.slice(0, REPEAT_ACCEL_AFTER - 1), Array(REPEAT_ACCEL_AFTER - 1).fill(50), 'the normal pace until the threshold');
    assert.ok(gaps.length > REPEAT_ACCEL_AFTER, 'the hold reaches the accelerated phase');
    assert.deepEqual(gaps.slice(REPEAT_ACCEL_AFTER - 1), Array(gaps.length - REPEAT_ACCEL_AFTER + 1).fill(fast), 'faster from then on');
    assert.ok(fast < 50);
});

test('edgeRepeat — acceleration: a release, a new states object or another key starts at the normal pace again', () => {
    const { REPEAT_ACCEL_AFTER } = requireRenderer('controller/controller-edge.js');
    const opts = { delay: 100, interval: 50 };
    const longHold = 100 + 50 * REPEAT_ACCEL_AFTER + 200;
    const st = {};
    holdRepeatTimes(st, 'down', 0, longHold, opts);                                  // accelerated by now
    const normalPace = (times) => assert.deepEqual(gapsOf(times), [50, 50, 50, 50]); // 4 gaps in a 300 ms hold, none faster
    normalPace(holdRepeatTimes(st, 'up', 0, 300, opts));                             // another key: its own count
    edgeRepeat(st, 'down', false, () => {}, { ...opts, now: longHold + 1 });         // release
    edgeRepeat(st, 'down', true, () => {}, { ...opts, now: longHold + 2 });          // fresh press
    normalPace(holdRepeatTimes(st, 'down', longHold + 3, longHold + 302, opts));
    normalPace(holdRepeatTimes({}, 'down', 0, 300, opts));                           // a new states object
});

test('edgeRepeat — acceleration is off with slow repeat (setRepeatScale ≠ 1)', () => {
    const { setRepeatScale, REPEAT_ACCEL_AFTER } = requireRenderer('controller/controller-edge.js');
    setRepeatScale(2);
    try {
        const times = holdRepeatTimes({}, 'down', 0, 200 + 100 * (REPEAT_ACCEL_AFTER + 5), { delay: 100, interval: 50 });
        assert.ok(times.length > REPEAT_ACCEL_AFTER + 2);
        assert.deepEqual([...new Set(gapsOf(times))], [100], 'the scaled pace all the way');
    } finally {
        setRepeatScale(1);
    }
});
