'use strict';

// lib/bluetooth/quit-disconnect.js — the user quit: the `disconnectOnExit` pref gates the controller disconnect, which never blocks or
// skips the quit (failure / hang), and a repeated quit request does not run a second disconnect.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createUserQuit } = require('../../lib/bluetooth/quit-disconnect.js');
const { QUIT_GAMEPAD_TIMEOUT_MS } = require('../../lib/timings.js');

function setup({ enabled = true, disconnect = async () => ['AA:BB'] } = {}) {
    const order = [];
    const logs = [];
    const userQuit = createUserQuit({
        quit: () => order.push('quit'),
        disconnectGamepads: () => { order.push('disconnect'); return disconnect(); },
        isEnabled: () => enabled,
        log: (msg) => logs.push(msg),
    });
    return { userQuit, order, logs };
}

test('pref on — the controllers are disconnected first, then the launcher quits', async () => {
    const { userQuit, order, logs } = setup();
    await userQuit();
    assert.deepEqual(order, ['disconnect', 'quit']);
    assert.match(logs.join('\n'), /1 controller\(s\) disconnected/);
});

test('pref off — a plain quit, bluetoothctl is not touched', async () => {
    const { userQuit, order } = setup({ enabled: false });
    await userQuit();
    assert.deepEqual(order, ['quit']);
});

test('a failing disconnect is logged and the launcher still quits', async () => {
    const { userQuit, order, logs } = setup({ disconnect: async () => { throw new Error('bluetoothctl: no adapter'); } });
    await userQuit();
    assert.deepEqual(order, ['disconnect', 'quit']);
    assert.match(logs.join('\n'), /controller disconnect failed: bluetoothctl: no adapter/);
});

test('a hanging disconnect is cut at QUIT_GAMEPAD_TIMEOUT_MS — the quit still happens', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { userQuit, order } = setup({ disconnect: () => new Promise(() => {}) });
    const done = userQuit();
    await Promise.resolve();
    assert.deepEqual(order, ['disconnect']);
    t.mock.timers.tick(QUIT_GAMEPAD_TIMEOUT_MS);
    await done;
    assert.deepEqual(order, ['disconnect', 'quit']);
});

test('a repeated quit request gets the running one — one disconnect, one quit', async () => {
    let release;
    const { userQuit, order } = setup({ disconnect: () => new Promise((r) => { release = () => r([]); }) });
    const a = userQuit();
    const b = userQuit();
    assert.equal(a, b);
    release();
    await a;
    assert.deepEqual(order, ['disconnect', 'quit']);
});
