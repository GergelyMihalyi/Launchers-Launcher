'use strict';

// tools/measure-resources/resource-report.js — CPU % from two snapshots, PSS / GPU memory, the reaped children, the table and JSON shape.

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReport, formatReport, ticksInWindow } = require('../../../tools/measure-resources/resource-report.js');

const BIN = '/opt/ll/node_modules/electron/dist/electron';
const proc = (pid, ppid, argv, t = {}) => ({
    pid, ppid, comm: 'electron', state: 'S', utime: 0, stime: 0, cutime: 0, cstime: 0, starttime: pid, argv, ...t,
});
const snapshot = (list) => new Map(list.map((p) => [p.pid, p]));

// A 10 s window at 100 ticks/s: 1 tick = 0.1 % of one core.
function sample() {
    const before = snapshot([
        proc(1, 0, ['/usr/lib/systemd/systemd', '--user']),
        proc(100, 1, [BIN, '/opt/ll'], { utime: 500, stime: 100, cutime: 40, cstime: 10 }),
        proc(101, 100, [BIN, '--type=gpu-process'], { utime: 300, stime: 0 }),
        proc(102, 100, [BIN, '--type=renderer'], { utime: 200, stime: 0 }),
        proc(103, 100, [BIN, '--type=utility', '--utility-sub-type=audio.mojom.AudioService'], { utime: 5 }),
    ]);
    const after = snapshot([
        proc(1, 0, ['/usr/lib/systemd/systemd', '--user']),
        proc(100, 1, [BIN, '/opt/ll'], { utime: 510, stime: 102, cutime: 70, cstime: 13 }), // 12 ticks = 1.2 %; children +33 = 3.3 %
        proc(101, 100, [BIN, '--type=gpu-process'], { utime: 305, stime: 0 }), // 0.5 %
        proc(102, 100, [BIN, '--type=renderer'], { utime: 2, stime: 1, starttime: 9999 }), // a new renderer on a reused pid: 0.3 %
        proc(104, 100, [BIN, '--type=utility', '--utility-sub-type=network.mojom.NetworkService'], { utime: 4 }), // born inside: 0.4 %
        proc(200, 100, ['/usr/bin/heroic'], { utime: 9000 }), // a launched launcher: excluded, not measured
        // an orphan of an earlier, killed instance
        proc(300, 1, ['/old/node_modules/electron/dist/electron', '--type=gpu-process']),
    ]);
    return { before, after };
}

test('ticksInWindow — the delta for the same process, everything for a new one (pid reuse by starttime)', () => {
    assert.equal(ticksInWindow({ utime: 10, stime: 5, starttime: 1 }, { utime: 4, stime: 1, starttime: 1 }), 10);
    assert.equal(ticksInWindow({ utime: 10, stime: 5, starttime: 2 }, { utime: 4, stime: 1, starttime: 1 }), 15);
    assert.equal(ticksInWindow({ utime: 3, stime: 0, starttime: 1 }, undefined), 3);
});

test('buildReport — CPU % per process and in total, PSS, GPU memory, reaped children, ended / excluded / orphans', () => {
    const { before, after } = sample();
    const r = buildReport({
        before, after, mainPid: 100, seconds: 10, clkTck: 100,
        pssKb: new Map([[100, 112640], [101, 66560], [102, 97280], [104, 24576], [300, 40960]]),
        gpu: new Map([[101, { vramMib: 144, gttMib: 12.5, clients: 1 }]]),
        app: { electron: BIN, appDir: '/opt/ll' },
    });
    const round = (n) => Math.round(n * 1000) / 1000;
    assert.deepEqual(r.processes.map((p) => [p.pid, p.label, round(p.cpuPct), p.pssMb]), [
        [100, 'main', 1.2, 110], [101, 'gpu-process', 0.5, 65], [102, 'renderer', 0.3, 95], [104, 'utility network', 0.4, 24],
    ]);
    assert.equal(round(r.total.cpuPct), 2.4);
    assert.equal(r.total.pssMb, 294);
    assert.equal(round(r.reapedChildrenCpuPct), 3.3);
    assert.deepEqual(r.gpuMemory, [{ pid: 101, vramMib: 144, gttMib: 12.5, clients: 1 }]);
    assert.deepEqual(r.ended, [{ pid: 103, label: 'utility audio' }]);
    assert.deepEqual(r.excluded, [{ pid: 200, comm: 'electron', cmd: 'heroic', descendants: 0 }]);
    assert.deepEqual(r.orphans, [{ pid: 300, ppid: 1, label: 'gpu-process', parent: 'electron', pssMb: 40 }]);
    assert.equal(r.windowSeconds, 10);
    // JSON-safe (the --json output)
    assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
});

test('buildReport — an unreadable PSS makes the total n/a; no fdinfo memory → a null GPU row; threads: the busiest first', () => {
    const { before, after } = sample();
    const threads = (list) => new Map([[100, new Map(list.map(([tid, comm, utime]) => [tid, { ...proc(tid, 100, []), comm, utime, starttime: 1 }]))]]);
    const r = buildReport({
        before, after, mainPid: 100, seconds: 10, clkTck: 100, pssKb: new Map([[100, 1024]]),
        threadsBefore: threads([[100, 'electron', 50], [110, 'Chrome_IOThread', 10], [111, 'idle', 7]]),
        threadsAfter: threads([[100, 'electron', 58], [110, 'Chrome_IOThread', 14], [111, 'idle', 7], [112, 'WorkerThread', 1]]),
    });
    assert.equal(r.total.pssMb, null);
    assert.deepEqual(r.gpuMemory, [{ pid: 101, vramMib: null, gttMib: null, clients: 0 }]);
    assert.deepEqual(r.processes[0].threads.map((t) => [t.comm, Math.round(t.cpuPct * 10) / 10]),
        [['electron', 0.8], ['Chrome_IOThread', 0.4], ['WorkerThread', 0.1]]);
    assert.equal(r.processes[1].threads, undefined, 'only the processes whose threads were read');
});

test('formatReport — the table, the totals and the notes', () => {
    const { before, after } = sample();
    const text = formatReport(buildReport({
        before, after, mainPid: 100, seconds: 10, clkTck: 100, pssKb: new Map([[100, 112640], [101, 66560], [102, 97280], [104, 24576]]),
        gpu: new Map([[101, { vramMib: 144, gttMib: 12.5, clients: 1 }]]), app: { electron: BIN, appDir: '/opt/ll' },
    }));
    assert.match(text, /^Launchers Launcher resource use — main PID 100, window 10\.0 s/);
    assert.match(text, /^ {2}100 +main +1\.20 +110\.0$/m);
    assert.match(text, /^ {2}104 +utility network +0\.40 +24\.0$/m);
    assert.match(text, /^ +total +2\.40 +294\.0$/m);
    assert.match(text, /Reaped child processes: 3\.30 %/);
    assert.match(text, /GPU memory \(gpu-process 101\): VRAM 144\.0 MiB, GTT 12\.5 MiB \(1 DRM client\)/);
    assert.match(text, /Ended during the window \(not counted\): 103 utility audio/);
    assert.match(text, /Excluded .*: 200 heroic$/m);
    assert.match(text, /Orphaned Electron helpers .*: 300 gpu-process under electron \(1\), PSS n\/a$/m);
});
