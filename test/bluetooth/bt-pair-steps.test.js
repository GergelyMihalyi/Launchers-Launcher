'use strict';

// lib/bluetooth/bt-pair-steps.js — the pairing session's decisions without a process: agent event + state → next state + actions.

const test = require('node:test');
const assert = require('node:assert/strict');
const { initialPairState, pairStep } = require('../../lib/bluetooth/bt-pair-steps.js');

const MAC = 'AA:BB:CC:DD:EE:FF';

/** Runs the events from the initial state, collecting every action. */
function run(events) {
    let state = initialPairState();
    const actions = [];
    for (const ev of events) {
        const step = pairStep(state, ev, MAC);
        state = step.state;
        actions.push(...step.actions);
    }
    return { state, actions };
}

test('pairStep — the agent registers → `pair <mac>` once; a PIN question waits as pending; paired → finish ok', () => {
    const { state, actions } = run([{ type: 'agent' }, { type: 'agent' }, { type: 'pin' }, { type: 'paired' }]);
    assert.deepEqual(actions, [{ write: `pair ${MAC}` }, { ask: { type: 'pin', code: null } }, { finish: { ok: true } }]);
    assert.deepEqual(state.pending, { type: 'pin' });
    assert.equal(state.sawAgent, true);
});

test('pairStep — the device forgotten: one rescan (log, scan on, timer), seen → scan off + pair again; a second loss finishes', () => {
    const { state, actions } = run([
        { type: 'agent' }, { type: 'unavailable', mac: MAC }, { type: 'seen', mac: '11:22:33:44:55:66' }, { type: 'seen', mac: MAC },
        { type: 'unavailable', mac: MAC },
    ]);
    assert.deepEqual(actions, [
        { write: `pair ${MAC}` },
        { log: `BT pair: ${MAC} no longer known, searching again` }, { write: 'scan on' }, { rescanTimer: 'arm' },
        { rescanTimer: 'clear' }, { write: 'scan off' }, { write: `pair ${MAC}` },
        { finish: { ok: false, error: 'not-available' } },
    ]);
    assert.equal(state.phase, 'pairing');
});

test('pairStep — numeric comparison: only the first code after the request asks; a repeated display code is shown once; cancel clears', () => {
    const { state, actions } = run([
        { type: 'confirm-code', code: '111111' }, { type: 'confirm-request' }, { type: 'confirm-code', code: '123456' },
        { type: 'confirm-code', code: '123456' }, { type: 'display', code: '42' }, { type: 'display', code: '42' }, { type: 'cancel' },
    ]);
    assert.deepEqual(actions, [
        { ask: { type: 'confirm', code: '123456' } }, { ask: { type: 'display', code: '42' } }, { ask: { type: 'cancel' } },
    ]);
    assert.equal(state.pending, null);
});

test('pairStep — the input state is never changed (a new object every step)', () => {
    const before = initialPairState();
    const frozen = Object.freeze({ ...before });
    const { state } = pairStep(frozen, { type: 'agent' }, MAC);
    assert.notEqual(state, frozen);
    assert.equal(frozen.phase, 'starting');
});
