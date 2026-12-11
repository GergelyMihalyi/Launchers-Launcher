'use strict';

// The idle sleep / controller disconnect decision (`idlePowerActions`) — renderer/home/idle-power.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../helpers/renderer-env.js');
const { idlePowerActions, AUTO_SUSPEND_WARN_MS } = requireRenderer('home/idle-power.js');

const MIN = 60 * 1000;
const none = () => ({ warn: false, suspend: false, disconnect: false });

test('idlePowerActions — both off: never anything', () => {
    assert.deepEqual(idlePowerActions(999 * MIN, { suspendMs: 0, disconnectMs: 0 }, none()), []);
});

test('idlePowerActions — no action before the threshold', () => {
    assert.deepEqual(idlePowerActions(5 * MIN, { suspendMs: 30 * MIN, disconnectMs: 10 * MIN }, none()), []);
});

test('idlePowerActions — disconnect at its own threshold', () => {
    assert.deepEqual(idlePowerActions(10 * MIN, { suspendMs: 30 * MIN, disconnectMs: 10 * MIN }, none()), ['disconnect']);
});

test('idlePowerActions — warning 1 minute before sleep, then sleep', () => {
    const cfg = { suspendMs: 30 * MIN, disconnectMs: 0 };
    assert.equal(AUTO_SUSPEND_WARN_MS, MIN);
    assert.deepEqual(idlePowerActions(29 * MIN, cfg, none()), ['warn']);
    assert.deepEqual(idlePowerActions(30 * MIN, cfg, { ...none(), warn: true }), ['suspend']);
});

test('idlePowerActions — once per phase: an action that already ran does not repeat', () => {
    const cfg = { suspendMs: 30 * MIN, disconnectMs: 10 * MIN };
    assert.deepEqual(idlePowerActions(40 * MIN, cfg, { warn: true, suspend: true, disconnect: true }), []);
    assert.deepEqual(idlePowerActions(40 * MIN, cfg, { warn: true, suspend: false, disconnect: true }), ['suspend']);
});

test('idlePowerActions — jump after wake-up (the warning was skipped): the sleep does not repeat', () => {
    // The time spent in suspend gives a huge idle time — but it already ran in this stretch.
    const cfg = { suspendMs: 30 * MIN, disconnectMs: 0 };
    assert.deepEqual(idlePowerActions(600 * MIN, cfg, { warn: false, suspend: true, disconnect: false }), []);
});

test('idlePowerActions — beyond the threshold, without warning: sleep right away (no warn)', () => {
    assert.deepEqual(idlePowerActions(31 * MIN, { suspendMs: 30 * MIN, disconnectMs: 0 }, none()), ['suspend']);
});

test('checkIdle — a wall-clock jump (NTP after boot, a changed system time) does not suspend: idle runs on the monotonic clock', (t) => {
    const { checkIdle, setIdleTimeoutMinutes } = requireRenderer('home/idle.js');
    const { setLastInputAt } = requireRenderer('gamepad.js');
    const { setAutoSuspendMinutes } = requireRenderer('home/idle-power.js');
    const calls = [];
    globalThis.launcher = stubLauncher({ systemAction: (a) => { calls.push(a); return Promise.resolve(); } });
    t.after(() => { globalThis.launcher = stubLauncher(); setAutoSuspendMinutes(0); });
    setIdleTimeoutMinutes(0); // no screensaver (its clock interval would keep the test alive)
    setAutoSuspendMinutes(30);
    checkIdle(); // the focus "return": a fresh count
    setLastInputAt(performance.now());
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3 * 60 * 60 * 1000 });
    checkIdle();
    assert.deepEqual(calls, [], 'three hours on the wall clock, no time on the monotonic one');
    setLastInputAt(performance.now() - 31 * 60 * 1000);
    checkIdle();
    assert.deepEqual(calls, ['suspend'], 'the monotonic idle time does suspend');
});
