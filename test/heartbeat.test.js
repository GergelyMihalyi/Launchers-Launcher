'use strict';

// renderer/heartbeat.js — the input loop's heartbeat to main's hang watchdog (lib/window/renderer-watchdog.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('./helpers/renderer-env.js');
const { heartbeatDue, heartbeatTick, sendHeartbeat, RENDERER_HEARTBEAT_MS } = requireRenderer('heartbeat.js');
const { pollGamepad } = requireRenderer('gamepad.js');

function spy(t) {
    const sent = [];
    const saved = globalThis.launcher;
    globalThis.launcher = stubLauncher({ rendererHeartbeat: (state) => { sent.push(state); } });
    t.after(() => { globalThis.launcher = saved; });
    return sent;
}

test('heartbeatDue — at most every RENDERER_HEARTBEAT_MS; the very first tick beats', () => {
    assert.equal(heartbeatDue(1000, -Infinity), true);
    assert.equal(heartbeatDue(1000 + RENDERER_HEARTBEAT_MS - 1, 1000), false);
    assert.equal(heartbeatDue(1000 + RENDERER_HEARTBEAT_MS, 1000), true);
});

test('sendHeartbeat — `{ idle, hidden }`: the screensaver is down, the page visible; the next tick right after it does not beat again', (t) => {
    const sent = spy(t);
    sendHeartbeat();
    heartbeatTick();
    heartbeatTick();
    assert.deepEqual(sent, [{ idle: false, hidden: false }]);
});

test('pollGamepad beats from the input loop itself, rate-limited', (t) => {
    const sent = spy(t);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const start = performance.now();
    sendHeartbeat();
    pollGamepad(); // a fresh beat: the loop's own tick right after stays quiet
    assert.equal(sent.length, 1);
    t.mock.method(performance, 'now', () => start + RENDERER_HEARTBEAT_MS + 1000);
    pollGamepad();
    pollGamepad();
    assert.equal(sent.length, 2);
});
