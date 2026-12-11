'use strict';

// lib/launch/launch-requests.js — only the newest launch request may spawn; a cancel or a newer request makes a waiting one stale.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLaunchRequests } = require('../../lib/launch/launch-requests.js');

const tick = () => new Promise((r) => setImmediate(r));

function setup() {
    const lines = [];
    const calls = [];
    const requests = createLaunchRequests({ log: (m) => lines.push(m) });
    const spawn = requests.guard('spawn', (what) => { calls.push(what); return 'spawned'; });
    return { requests, spawn, calls, lines };
}

test('launch requests — a request spawns after its awaits when nothing outdated it', async () => {
    const { requests, spawn, calls } = setup();
    await requests.run(async () => { await tick(); return spawn('a'); });
    assert.deepEqual(calls, ['a']);
});

test('launch requests — a cancel while the request waits drops its spawn (logged)', async () => {
    const { requests, spawn, calls, lines } = setup();
    const pending = requests.run(async () => { await tick(); return spawn('a'); });
    requests.cancel();
    assert.equal(await pending, undefined);
    assert.deepEqual(calls, []);
    assert.match(lines[0], /Launch dropped \(spawn\)/);
});

test('launch requests — a newer request outdates the waiting one; the newer still spawns', async () => {
    const { requests, spawn, calls } = setup();
    const older = requests.run(async () => { await tick(); await tick(); return spawn('old'); });
    const newer = requests.run(async () => { await tick(); return spawn('new'); });
    await Promise.all([older, newer]);
    assert.deepEqual(calls, ['new']);
});

test('launch requests — a request started after a cancel spawns', async () => {
    const { requests, spawn, calls } = setup();
    requests.cancel();
    await requests.run(async () => { await tick(); return spawn('a'); });
    assert.deepEqual(calls, ['a']);
});

test('launch requests — a call outside any request always runs (Steam opened by the frame generation setup)', () => {
    const { requests, spawn, calls } = setup();
    requests.cancel();
    assert.equal(spawn('outside'), 'spawned');
    assert.deepEqual(calls, ['outside']);
});
