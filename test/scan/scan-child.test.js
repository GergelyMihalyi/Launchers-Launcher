'use strict';

// lib/scan/scan-child.js — the scan child process. The reason it is a process and not a worker thread: a child stuck in a syscall (here
// a FIFO `open` without a writer, the stand-in for a read on a `hard` NFS mount of a sleeping NAS) still dies on SIGKILL — a worker thread
// stuck the same way never stops, and it hangs the app's exit.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { tmpDir } = require('../helpers/fs.js');
const { startScanChild } = require('../../lib/scan/scan-child.js');
const { createScanPool } = require('../../lib/scan/scan-pool.js');

// A child that blocks in `open()` on the FIFO (`argv[2]`) at its first request.
function stuckChildSetup() {
    const dir = tmpDir('gl-scan-child-');
    const fifo = path.join(dir, 'fifo');
    execFileSync('mkfifo', [fifo]);
    const entry = path.join(dir, 'stuck-child.js');
    fs.writeFileSync(entry, "process.on('message', () => { require('fs').openSync(process.argv[2], 'r'); });\n");
    return { fifo, entry };
}

const exited = (child) => new Promise((resolve) => child.on('exit', resolve));

// The child's state letter in /proc (S = sleeping in a syscall), once it has had time to block.
async function blockedState(pid) {
    for (let i = 0; i < 50; i++) {
        await new Promise((r) => setTimeout(r, 20));
        const state = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[0];
        if (state === 'S') return state;
    }
    return 'not blocked';
}

test('a child blocked in a syscall dies on terminate() (SIGKILL)', async () => {
    const { fifo, entry } = stuckChildSetup();
    const child = startScanChild({ persistDir: fifo, entry });
    const exit = exited(child);
    child.postMessage({ id: 1, source: 'x', args: [] });
    assert.equal(await blockedState(child.pid), 'S');
    child.terminate();
    assert.equal(await exit, 'SIGKILL');
});

test('the pool: a request stuck in a real child times out, the child is killed', async () => {
    const { fifo, entry } = stuckChildSetup();
    let child = null;
    const pool = createScanPool({
        jobTimeoutMs: 300,
        startChild: () => (child = startScanChild({ persistDir: fifo, entry })),
    });
    const keepAlive = setTimeout(() => {}, 5000); // the pool's timers are unref-ed
    try {
        const scan = pool.scan('melonds', ['/nfs']);
        const exit = exited(child);
        await assert.rejects(scan, /scan timeout \(melonds/);
        assert.equal(await exit, 'SIGKILL');
    } finally {
        clearTimeout(keepAlive);
        pool.terminate();
    }
});

test('a real child answers over IPC with the structured clone (Map, Buffer)', async () => {
    const dir = tmpDir('gl-scan-child-');
    const entry = path.join(dir, 'echo-child.js');
    fs.writeFileSync(entry, "process.on('message', (m) => process.send({ id: m.id, ok: true, result: { map: new Map([['a', 1]]), "
        + "buf: Buffer.from('hi') } }));\n");
    const child = startScanChild({ entry });
    try {
        const reply = new Promise((resolve) => child.on('message', resolve));
        child.postMessage({ id: 7 });
        const msg = await reply;
        assert.equal(msg.id, 7);
        assert.equal(msg.result.map.get('a'), 1);
        assert.equal(Buffer.from(msg.result.buf).toString(), 'hi');
    } finally {
        child.terminate();
    }
});
