'use strict';

// lib/scan/scan-pool.js + lib/scan/scan-worker.js + lib/scan/scan-sources.js — the heavy library scans in a scan child process. A real
// forked child (with an empty temp config root), plus a fake child for the error / timeout / fallback branches.

const test = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('../helpers/fs.js');
const { EventEmitter } = require('events');
const { createScanPool, MAX_RESPAWNS } = require('../../lib/scan/scan-pool.js');
const { SCAN_SOURCES, runScan } = require('../../lib/scan/scan-sources.js');

test('SCAN_SOURCES — the 4 heavy sources are functions', () => {
    for (const id of ['melonds', 'ppsspp', 'duckstation', 'retroAll']) {
        assert.equal(typeof SCAN_SOURCES[id], 'function', id);
    }
    assert.throws(() => runScan('no-such', []), /unknown scan source/);
});

test('real child — empty config root → empty list, unknown source → rejection', async () => {
    const pool = createScanPool();
    try {
        const dir = tmpDir();
        assert.deepEqual(await pool.scan('ppsspp', [dir]), []);
        assert.deepEqual(await pool.scan('duckstation', [dir]), []);
        assert.deepEqual(await pool.scan('melonds', [dir, []]), []);
        // the emulators walking ROM folders run in the child too
        assert.deepEqual(await pool.scan('pcsx2', [dir]), []);
        assert.deepEqual(await pool.scan('dolphin', [dir, dir]), []);
        assert.deepEqual(await pool.scan('cemu', [dir, dir]), []);
        assert.deepEqual(await pool.scan('ryujinx', [dir]), []);
        await assert.rejects(pool.scan('no-such', []), /unknown scan source/);
        assert.equal(pool.isInProcess(), false);
    } finally {
        pool.terminate();
    }
});

test('real child — concurrent requests are all answered (id pairing)', async () => {
    const pool = createScanPool();
    try {
        const dir = tmpDir();
        const results = await Promise.all([
            pool.scan('ppsspp', [dir]), pool.scan('duckstation', [dir]), pool.scan('retroAll', [dir]),
        ]);
        assert.equal(results.length, 3);
        for (const r of results) assert.ok(Array.isArray(r));
    } finally {
        pool.terminate();
    }
});

class FakeChild extends EventEmitter {
    constructor() { super(); FakeChild.instances.push(this); this.posted = []; }
    postMessage(msg) { this.posted.push(msg); }
    terminate() { this.terminated = true; }
}
FakeChild.instances = [];
const startFake = () => new FakeChild();
const answer = (c, i, result) => c.emit('message', { id: c.posted[i].id, ok: true, result });

// The pool's timers are `unref`-ed (they do not keep the process alive) — a ref-ed one holds it for the test.
async function holdingLoop(fn) {
    const keepAlive = setTimeout(() => {}, 5000);
    try { return await fn(); } finally { clearTimeout(keepAlive); }
}

// A stuck (never answering) child must not leave a request pending forever — nor take the requests queued behind it with it.
test('timeout → only the stuck request fails, the child is killed, the queued request goes to a fresh child', async () => {
    FakeChild.instances = [];
    const logs = [];
    const pool = createScanPool({ startChild: startFake, jobTimeoutMs: 20, log: (m) => logs.push(m) });
    const stuck = pool.scan('melonds', ['/nfs']);
    const queued = pool.scan('ppsspp', ['/x']);
    await holdingLoop(() => assert.rejects(stuck, /timeout \(melonds/));
    assert.equal(FakeChild.instances[0].terminated, true);
    assert.match(logs.join('\n'), /timeout \(melonds.*killed/);
    assert.equal(FakeChild.instances.length, 2, 'a fresh child for the queued request');
    const fresh = FakeChild.instances[1];
    assert.deepEqual(fresh.posted.map((m) => m.source), ['ppsspp']);
    answer(fresh, 0, ['ok']);
    assert.deepEqual(await queued, ['ok']);
});

test('timeout → the source rests (fails at once), other sources run; after the pause it is scanned again', async () => {
    FakeChild.instances = [];
    let t = 1000;
    const pool = createScanPool({ startChild: startFake, jobTimeoutMs: 20, sourcePauseMs: 500, now: () => t });
    await holdingLoop(() => assert.rejects(pool.scan('melonds', ['/nfs']), /timeout/));
    await assert.rejects(pool.scan('melonds', ['/nfs']), /resting after a timeout: melonds/);
    assert.equal(FakeChild.instances.length, 1, 'no child started for a resting source');
    const other = pool.scan('ppsspp', ['/x']);
    answer(FakeChild.instances[1], 0, ['p']);
    assert.deepEqual(await other, ['p']);
    t += 501;
    const again = pool.scan('melonds', ['/nfs']);
    answer(FakeChild.instances[1], 1, ['m']);
    assert.deepEqual(await again, ['m']);
    pool.terminate();
});

test('child exit → the pending request is rejected, the next scan starts a new child', async () => {
    FakeChild.instances = [];
    const pool = createScanPool({ startChild: startFake });
    const p = pool.scan('ppsspp', ['/x']);
    FakeChild.instances[0].emit('exit', 1);
    await assert.rejects(p, /stopped/);
    const p2 = pool.scan('ppsspp', ['/x']);
    assert.equal(FakeChild.instances.length, 2);
    answer(FakeChild.instances[1], 0, [1, 2]);
    assert.deepEqual(await p2, [1, 2]);
});

// After repeated child errors NO synchronous (main-process) run,
// but a pause (requests fail at once), then a fresh child attempt.
test(`pauses after ${MAX_RESPAWNS} consecutive child failures (no sync fallback), then tries again`, async () => {
    FakeChild.instances = [];
    let t = 1000;
    const pool = createScanPool({ startChild: startFake, cooldownMs: 500, now: () => t });
    for (let i = 0; i < MAX_RESPAWNS; i++) {
        const p = pool.scan('ppsspp', ['/x']);
        FakeChild.instances[i].emit('error', new Error('boom'));
        await assert.rejects(p);
    }
    assert.equal(pool.isInProcess(), false);
    await assert.rejects(pool.scan('ppsspp', [tmpDir()]), /paused/);
    assert.equal(FakeChild.instances.length, MAX_RESPAWNS, 'no child starts during the pause');
    t += 501;
    const p = pool.scan('ppsspp', ['/x']);
    assert.equal(FakeChild.instances.length, MAX_RESPAWNS + 1, 'a fresh child after the pause');
    answer(FakeChild.instances[MAX_RESPAWNS], 0, []);
    assert.deepEqual(await p, []);
});

test('the child cannot be started → immediately in-process', async () => {
    const pool = createScanPool({ startChild: () => { throw new Error('no fork'); } });
    assert.deepEqual(await pool.scan('duckstation', [tmpDir()]), []);
    assert.equal(pool.isInProcess(), true);
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// An idle child is stopped (its memory would otherwise stay through every game session); this is not a failure.
test('idle child → stopped after idleMs, the next scan starts a new one, no failure budget used', async () => {
    FakeChild.instances = [];
    const logs = [];
    const pool = createScanPool({ startChild: startFake, idleMs: 10, log: (m) => logs.push(m) });
    for (let round = 0; round <= MAX_RESPAWNS; round++) {
        const p = pool.scan('ppsspp', ['/x']);
        const c = FakeChild.instances[round];
        answer(c, 0, [round]);
        assert.deepEqual(await p, [round]);
        await wait(30);
        assert.equal(c.terminated, true, `round ${round}: the idle child is stopped`);
        c.emit('exit', 'SIGKILL'); // the exit of a deliberately stopped child is not a failure (no cooldown below)
    }
    assert.equal(FakeChild.instances.length, MAX_RESPAWNS + 1);
    assert.match(logs.join('\n'), /scan process idle — stopped/);
    assert.doesNotMatch(logs.join('\n'), /scan process stopped \(/);
    pool.terminate();
});

test('idle stop waits for every pending request; a new request in time keeps the child', async () => {
    FakeChild.instances = [];
    const pool = createScanPool({ startChild: startFake, idleMs: 20 });
    const a = pool.scan('ppsspp', ['/a']);
    const b = pool.scan('ppsspp', ['/b']);
    const c = FakeChild.instances[0];
    answer(c, 0, 'a');
    await a;
    await wait(40);
    assert.equal(c.terminated, undefined, 'one request still pending → the child stays');
    answer(c, 1, 'b');
    await b;
    await wait(5);
    const next = pool.scan('ppsspp', ['/c']); // before idleMs → the same child
    assert.equal(FakeChild.instances.length, 1);
    answer(c, 2, 'c');
    assert.equal(await next, 'c');
    pool.terminate();
});
