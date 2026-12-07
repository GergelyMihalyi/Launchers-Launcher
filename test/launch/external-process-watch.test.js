'use strict';

// lib/launch/external-process-watch.js — watching a process the launcher did not spawn (switchToRunning). The PID check is injected.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createExternalProcessWatch } = require('../../lib/launch/external-process-watch.js');

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const TIMINGS = { externalWatchMs: 5, externalWatchMaxMs: 10000, hideFallbackMs: 777 };

function makeWatch(over = {}) {
    const ended = [];
    let alive = true;
    const watch = createExternalProcessWatch({
        onEnded: (d) => ended.push(d), timings: TIMINGS, now: () => performance.now(), log: () => {}, isAlive: () => alive, ...over,
    });
    return { watch, ended, kill: () => { alive = false; } };
}

test('no PID → the fallback delay at once, no polling', () => {
    const { watch, ended } = makeWatch();
    watch.watch(0, 'steam');
    assert.deepEqual(ended, [777]);
});

test('polls while the PID lives, onEnded() once it is gone', async () => {
    const { watch, ended, kill } = makeWatch();
    watch.watch(1234, 'lutris');
    await delay(25);
    assert.deepEqual(ended, []);
    kill();
    await delay(25);
    assert.deepEqual(ended, [undefined]);
});

test('the upper bound ends the watch even while the PID lives', async () => {
    const { watch, ended } = makeWatch({ timings: { ...TIMINGS, externalWatchMaxMs: 10 } });
    watch.watch(1234, 'lutris');
    await delay(40);
    assert.deepEqual(ended, [undefined]);
});

test('clear() stops the polling', async () => {
    const { watch, ended, kill } = makeWatch();
    watch.watch(1234, 'lutris');
    watch.clear();
    kill();
    await delay(25);
    assert.deepEqual(ended, []);
});
