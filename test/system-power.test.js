'use strict';

// lib/system-power.js — the system-action whitelist + the sleep timer's state machine.
// The actual `systemctl` call is NOT tested (like the repo's other libs calling real system
// binaries, e.g. lib/output/cec.js / lib/bluetooth/bluetooth.js — GUI/Electron logic is not
// tested, see docs/dev/testing.md), only the state machine: the guard of an unknown `system-action` +
// the synchronous arm/clear state transitions of the sleep timer. Every `armSleepTimer`/
// `setSleepTimer` call is closed IMMEDIATELY with `clearSleepTimer()`, so no live
// `setTimeout` stays in the test runner's event loop (30-90 minute real timers).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSystemPower, SYSTEM_ACTIONS, SLEEP_TIMER_OPTIONS } = require('../lib/system-power.js');

function fakeDeps() {
    const logs = [];
    const sent = [];
    return {
        logs,
        sent,
        log: (msg) => logs.push(msg),
        sendToRenderer: (channel, payload) => sent.push({ channel, payload }),
    };
}

test('SYSTEM_ACTIONS / SLEEP_TIMER_OPTIONS — the whitelist is exported', () => {
    assert.deepEqual(SYSTEM_ACTIONS, { poweroff: 'poweroff', reboot: 'reboot', suspend: 'suspend' });
    assert.deepEqual(SLEEP_TIMER_OPTIONS, [0, 30, 60, 90]);
});

test('dispatchSystemAction — unknown action: logs, but calls nothing, does not throw', () => {
    const deps = fakeDeps();
    const power = createSystemPower(deps);
    assert.doesNotThrow(() => power.dispatchSystemAction('bogus'));
    assert.doesNotThrow(() => power.dispatchSystemAction('constructor')); // an inherited key is no action
    assert.equal(deps.sent.length, 0);
    assert.equal(deps.logs.filter((l) => l.includes('unknown action')).length, 2);
});

test('getSleepTimerState — initially off', () => {
    const power = createSystemPower(fakeDeps());
    assert.deepEqual(power.getSleepTimerState(), { minutes: 0, endsAt: null });
});

test('armSleepTimer(0) — no-op, stays off', () => {
    const power = createSystemPower(fakeDeps());
    power.armSleepTimer(0);
    assert.deepEqual(power.getSleepTimerState(), { minutes: 0, endsAt: null });
});

test('armSleepTimer(30) — sets minutes/endsAt immediately (about now + 30 minutes), then clearSleepTimer resets it', () => {
    const power = createSystemPower(fakeDeps());
    const before = Date.now();
    power.armSleepTimer(30);
    const state = power.getSleepTimerState();
    assert.equal(state.minutes, 30);
    assert.ok(state.endsAt >= before + 30 * 60000 && state.endsAt <= Date.now() + 30 * 60000 + 1000);
    power.clearSleepTimer();
    assert.deepEqual(power.getSleepTimerState(), { minutes: 0, endsAt: null });
});

test('armSleepTimer — a repeated call replaces the previous one (does not accumulate), then clear', () => {
    const power = createSystemPower(fakeDeps());
    power.armSleepTimer(30);
    power.armSleepTimer(60);
    assert.equal(power.getSleepTimerState().minutes, 60);
    power.clearSleepTimer();
});

test('setSleepTimer — accepts only the whitelisted minute values, everything else as 0 (off)', () => {
    const power = createSystemPower(fakeDeps());
    assert.deepEqual(power.setSleepTimer(999), { minutes: 0, endsAt: null });
    const state = power.setSleepTimer(90);
    assert.equal(state.minutes, 90);
    power.clearSleepTimer();
});

// The sleep timer on mocked timers + a mocked wall clock (`Date`); `exec` is a spy (no real systemctl). A suspend is simulated by
// moving only the wall clock (`setTime`) — the monotonic timers do not advance while the machine sleeps.
function timedPower(t) {
    t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 0 });
    const deps = fakeDeps();
    const calls = [];
    const power = createSystemPower({ ...deps, exec: async (cmd, args) => { calls.push([cmd, ...args]); } });
    return { deps, calls, power };
}

test('sleep timer — warns once in the last minute, at the deadline suspends and pushes the cleared state', (t) => {
    const { deps, calls, power } = timedPower(t);
    power.armSleepTimer(30);
    t.mock.timers.tick(29 * 60000 + 15000);
    t.mock.timers.tick(15000);
    assert.equal(deps.sent.filter((s) => s.channel === 'sleep-timer-warning').length, 1);
    assert.equal(calls.length, 0);
    t.mock.timers.tick(30000);
    assert.deepEqual(calls, [['systemctl', '--no-ask-password', 'suspend']]);
    assert.deepEqual(deps.sent.at(-1), { channel: 'sleep-timer-changed', payload: { minutes: 0, endsAt: null } });
    assert.deepEqual(power.getSleepTimerState(), { minutes: 0, endsAt: null });
});

test('sleep timer — the machine slept through the deadline: ends WITHOUT a second suspend after the resume', (t) => {
    const { deps, calls, power } = timedPower(t);
    power.armSleepTimer(60);
    t.mock.timers.tick(10 * 60000);
    t.mock.timers.setTime(8 * 3600000); // suspended by hand for ~8 hours
    t.mock.timers.tick(15000);
    assert.equal(calls.length, 0);
    assert.deepEqual(deps.sent.at(-1), { channel: 'sleep-timer-changed', payload: { minutes: 0, endsAt: null } });
    t.mock.timers.tick(60 * 60000);
    assert.equal(calls.length, 0);
});

test('sleep timer — a short suspend before the deadline: still suspends at the wall-clock deadline', (t) => {
    const { calls, power } = timedPower(t);
    power.armSleepTimer(30);
    t.mock.timers.tick(10 * 60000);
    t.mock.timers.setTime(15 * 60000); // asleep for 5 minutes
    t.mock.timers.tick(15 * 60000);
    assert.equal(calls.length, 1);
});
