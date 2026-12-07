'use strict';

// lib/launch/force-close.js — the process side of the PS + Select force close: /proc parsing, the descendant walk, and which
// processes get SIGTERM / SIGKILL (on a fake process table + fake kill — no real process is signalled).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const { parseProcStat, readProcessTable, descendantPids, createForceClose } = require('../../lib/launch/force-close.js');

test('parseProcStat — comm with spaces and parentheses, ppid after the LAST ")"', () => {
    assert.deepEqual(parseProcStat('1234 (Web Content) S 1200 1234 1234 0 -1'), { comm: 'Web Content', ppid: 1200 });
    assert.deepEqual(parseProcStat('55 (a) b) (c) R 7 55 55'), { comm: 'a) b) (c', ppid: 7 });
    assert.equal(parseProcStat('garbage'), null);
    assert.equal(parseProcStat(''), null);
});

test('readProcessTable — numeric dirs only, unreadable entries skipped', () => {
    const root = tmpDir('proc-');
    writeFile(root, '10/stat', '10 (bash) S 1 10 10');
    writeFile(root, '11/stat', '11 (game) S 10 10 10');
    writeFile(root, 'self/stat', '11 (game) S 10 10 10');
    writeFile(root, '12/other', 'x'); // no stat
    const t = readProcessTable(root);
    assert.deepEqual([...t.entries()].sort((a, b) => a[0] - b[0]), [[10, { comm: 'bash', ppid: 1 }], [11, { comm: 'game', ppid: 10 }]]);
    assert.equal(readProcessTable(path.join(root, 'missing')).size, 0);
});

// A flatpak sandbox as seen from the host: flatpak run (=outer bwrap) 100 → inner bwrap (init) 101 → app 102 → helper 103;
// xdg-dbus-proxy 104 under the outer one. Plus an unrelated process 200.
const TABLE = new Map([
    [100, { comm: 'bwrap', ppid: 1 }],
    [101, { comm: 'bwrap', ppid: 100 }],
    [102, { comm: 'pcsx2-qt', ppid: 101 }],
    [103, { comm: 'helper', ppid: 102 }],
    [104, { comm: 'xdg-dbus-proxy', ppid: 100 }],
    [200, { comm: 'other', ppid: 1 }],
]);

test('descendantPids — breadth first, without the root', () => {
    assert.deepEqual(descendantPids(TABLE, 100), [101, 104, 102, 103]);
    assert.deepEqual(descendantPids(TABLE, 102), [103]);
    assert.deepEqual(descendantPids(TABLE, 999), []);
});

function make({ sandboxes = [], table = TABLE, killOk = true } = {}) {
    const signals = [];
    const flatpakKills = [];
    const fc = createForceClose({
        log: () => {},
        listFlatpakSandboxes: async () => sandboxes,
        killFlatpakApp: async (id) => { flatpakKills.push(id); return killOk; },
        readTable: () => table,
        kill: (pid, sig) => { if (!table.has(pid)) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' }); signals.push([pid, sig]); },
    });
    return { fc, signals, flatpakKills };
}

test('terminate — flatpak: SIGTERM only to the processes UNDER the sandbox init (not the bwraps / dbus proxy)', async () => {
    const { fc, signals, flatpakKills } = make({ sandboxes: [{ appId: 'net.pcsx2.PCSX2', pid: 100, childPid: 101 }] });
    const res = await fc.terminate({ pid: 100, flatpakId: 'net.pcsx2.PCSX2' });
    assert.equal(res.method, 'sigterm');
    assert.deepEqual(signals, [[102, 'SIGTERM'], [103, 'SIGTERM']]);
    assert.deepEqual(res.targets, [{ pid: 102, comm: 'pcsx2-qt' }, { pid: 103, comm: 'helper' }]);
    assert.deepEqual(flatpakKills, []);
});

test('terminate — flatpak: no instance with our PID → falls back to the app id; nothing found → flatpak kill right away', async () => {
    const byId = make({ sandboxes: [{ appId: 'net.pcsx2.PCSX2', pid: 555, childPid: 101 }] });
    await byId.fc.terminate({ pid: 100, flatpakId: 'net.pcsx2.PCSX2' });
    assert.deepEqual(byId.signals.map((s) => s[0]), [102, 103]);
    const none = make({ sandboxes: [] });
    const res = await none.fc.terminate({ pid: 100, flatpakId: 'net.pcsx2.PCSX2' });
    assert.equal(res.method, 'flatpak-kill');
    assert.deepEqual(none.flatpakKills, ['net.pcsx2.PCSX2']);
    assert.deepEqual(none.signals, []);
});

test('terminate — native: the spawned process AND its descendants get SIGTERM', async () => {
    const { fc, signals } = make();
    const res = await fc.terminate({ pid: 102, flatpakId: null });
    assert.deepEqual(signals, [[102, 'SIGTERM'], [103, 'SIGTERM']]);
    assert.equal(res.targets.length, 2);
});

test('forceKill — flatpak: flatpak kill only while our process still runs', async () => {
    const alive = make();
    assert.equal(await alive.fc.forceKill({ pid: 100, flatpakId: 'x.y.Z', targets: [], childAlive: true }), 1);
    assert.deepEqual(alive.flatpakKills, ['x.y.Z']);
    const gone = make();
    assert.equal(await gone.fc.forceKill({ pid: 100, flatpakId: 'x.y.Z', targets: [], childAlive: false }), 0);
    assert.deepEqual(gone.flatpakKills, []);
});

test('forceKill — native: SIGKILL to the survivors with the SAME comm (a reused PID is spared) + the live child tree', async () => {
    const table = new Map([
        [102, { comm: 'pcsx2-qt', ppid: 1 }], // survived, orphaned
        [103, { comm: 'reused', ppid: 1 }],   // PID reused by another program meanwhile
    ]);
    const { fc, signals } = make({ table });
    const targets = [{ pid: 102, comm: 'pcsx2-qt' }, { pid: 103, comm: 'helper' }, { pid: 104, comm: 'gone' }];
    assert.equal(await fc.forceKill({ pid: 50, flatpakId: null, targets, childAlive: false }), 1);
    assert.deepEqual(signals, [[102, 'SIGKILL']]);
});
