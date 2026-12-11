'use strict';

// lib/launch/session-handoff.js — the running session handed over to the next run of the launcher (a crash, a watcher restart): saved
// with its PID's start time and a system-wide monotonic stamp, found again only while it is the same process, removed when stale.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('../helpers/fs.js');
const { pickMeta, parseHandoff, createSessionHandoff } = require('../../lib/launch/session-handoff.js');

const statLine = (pid, state, starttime) =>
    `${pid} (game) ${state} 1 ${pid} ${pid} 0 -1 4194560 100 0 0 0 5 3 0 0 20 0 1 0 ${starttime} 1000 50`;

function setup() {
    const procRoot = tmpDir('gl-handoff-proc-');
    const proc = (pid, state, starttime) => {
        fs.mkdirSync(path.join(procRoot, String(pid)), { recursive: true });
        fs.writeFileSync(path.join(procRoot, String(pid), 'stat'), statLine(pid, state, starttime));
    };
    const dir = path.join(tmpDir('gl-handoff-'), 'launchers-launcher');
    let ns = 10_000_000_000n;
    const logs = [];
    const handoff = createSessionHandoff({ dir, log: (m) => logs.push(m), hrtimeNs: () => ns, procRoot });
    return { handoff, proc, logs, file: path.join(dir, 'active-session.json'), advanceMs: (ms) => { ns += BigInt(ms) * 1_000_000n; } };
}

const launch = { appId: 'steam-game-570', pid: 4242, cmd: 'steam', args: ['-applaunch', '570'], name: 'Dota 2' };

test('save → findLive: the same process comes back with its length so far; a 0600 file in its own folder', () => {
    const { handoff, proc, file, advanceMs } = setup();
    proc(4242, 'S', '777');
    handoff.save({ ...launch, meta: { name: 'Dota', cover: '/c.png', key: 'x', params: { a: 1 } } });
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    advanceMs(90_000);
    assert.deepEqual(handoff.findLive(), {
        appId: 'steam-game-570', pid: 4242, starttime: '777', cmd: 'steam', args: ['-applaunch', '570'],
        meta: { name: 'Dota', cover: '/c.png' }, name: 'Dota 2', startedNs: '10000000000', elapsedMs: 90_000,
    });
});

test('a taken-over session saved again keeps its original start stamp', () => {
    const { handoff, proc, advanceMs } = setup();
    proc(4242, 'S', '777');
    handoff.save(launch);
    advanceMs(60_000);
    const first = handoff.findLive();
    handoff.save({ ...launch, startedNs: first.startedNs }); // the next run's begin()
    advanceMs(30_000);
    assert.equal(handoff.findLive().elapsedMs, 90_000);
});

test('findLive — the PID reused by another process, or a zombie: the record is removed', () => {
    for (const [state, starttime] of [['S', '999'], ['Z', '777']]) {
        const { handoff, proc, file, logs } = setup();
        proc(4242, 'S', '777');
        handoff.save(launch);
        proc(4242, state, starttime);
        assert.equal(handoff.findLive(), null);
        assert.equal(fs.existsSync(file), false);
        assert.match(logs.join('\n'), /no longer runs — removed/);
    }
});

test('findLive — an invalid record is removed', () => {
    const { handoff, file, logs } = setup();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ version: 1, appId: 'x' }));
    assert.equal(handoff.findLive(), null);
    assert.equal(fs.existsSync(file), false);
    assert.match(logs.join('\n'), /invalid record — removed/);
});

test('no record (the usual start) → null, nothing logged; clear() without a record is fine', () => {
    const { handoff, logs } = setup();
    assert.equal(handoff.findLive(), null);
    handoff.clear();
    assert.deepEqual(logs, []);
});

test('save — a process already gone, no PID, or no folder: nothing written', () => {
    const { handoff, file } = setup();
    handoff.save(launch); // no /proc entry
    handoff.save({ ...launch, pid: 0 });
    assert.equal(fs.existsSync(file), false);
    const none = createSessionHandoff({ dir: null, log: () => {} });
    none.save(launch);
    assert.equal(none.findLive(), null);
});

test('parseHandoff — only a complete record of this version; pickMeta — the three fields a taken-over session needs', () => {
    const ok = { version: 1, appId: 'a', pid: 5, starttime: '1', cmd: 'x', args: [], meta: null, name: null, startedNs: '2' };
    assert.deepEqual(parseHandoff(ok), { appId: 'a', pid: 5, starttime: '1', cmd: 'x', args: [], meta: null, name: null, startedNs: '2' });
    for (const bad of [null, 'x', { ...ok, version: 2 }, { ...ok, pid: -1 }, { ...ok, pid: 1.5 }, { ...ok, starttime: 'x' },
        { ...ok, startedNs: 5 }, { ...ok, cmd: '' }, { ...ok, args: [1] }, { ...ok, appId: '' }]) {
        assert.equal(parseHandoff(bad), null, JSON.stringify(bad));
    }
    assert.deepEqual(pickMeta({ name: 'N', cover: '', wmMatch: 'w', other: 'x' }), { name: 'N', wmMatch: 'w' });
    assert.equal(pickMeta({ key: 'k' }), null);
});

test('the real /proc: this process is found again', () => {
    const dir = path.join(tmpDir('gl-handoff-real-'), 'll');
    const handoff = createSessionHandoff({ dir, log: () => {} });
    handoff.save({ ...launch, pid: process.pid });
    const live = handoff.findLive();
    assert.equal(live.pid, process.pid);
    assert.ok(live.elapsedMs >= 0);
    handoff.clear();
    assert.equal(handoff.findLive(), null);
});
