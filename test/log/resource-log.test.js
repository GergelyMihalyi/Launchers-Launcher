'use strict';

// lib/log/resource-log.js — the hourly `[resources]` line: per-type CPU / memory from `getAppMetrics()`-shaped data, the spawned
// commands of the interval, the reaped children's CPU; the scheduler with injected clock and sources.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    createResourceLog, summarizeMetrics, diffExecCommands, formatResourceLine, childCpuSecondsFromStat, processLabel,
} = require('../../lib/log/resource-log.js');
const timings = require('../../lib/timings.js');

const HOUR = 3600000;
// An `app.getAppMetrics()` entry: `cum` = cumulative CPU seconds, `kb` = working set.
const metric = (type, pid, cum, kb, extra = {}) => ({
    type, pid, creationTime: 1000 + pid, cpu: { percentCPUUsage: 0, cumulativeCPUUsage: cum }, memory: { workingSetSize: kb }, ...extra,
});
const network = (pid, cum, kb) => metric('Utility', pid, cum, kb, { name: 'Network Service', serviceName: 'network.mojom.NetworkService' });

test('processLabel — main / renderer / gpu / zygote, a utility by its service', () => {
    assert.equal(processLabel(metric('Browser', 1, 0, 0)), 'main');
    assert.equal(processLabel(metric('Tab', 1, 0, 0)), 'renderer');
    assert.equal(processLabel(metric('GPU', 1, 0, 0)), 'gpu');
    assert.equal(processLabel(metric('Zygote', 1, 0, 0)), 'zygote');
    assert.equal(processLabel(network(1, 0, 0)), 'network');
    assert.equal(processLabel(metric('Utility', 1, 0, 0, { serviceName: 'audio.mojom.AudioService' })), 'audio');
    assert.equal(processLabel(metric('Utility', 1, 0, 0)), 'utility');
    assert.equal(processLabel(metric('Sandbox helper', 1, 0, 0)), 'sandbox-helper');
});

test('summarizeMetrics — CPU = the cumulative delta over the interval, per type; a new process counts whole', () => {
    const prev = new Map([['10:1010', 100], ['20:1020', 50], ['21:1021', 10]]);
    const now = [
        metric('Browser', 10, 100 + 36, 102400), // 36 s in an hour = 1 %
        metric('Tab', 20, 50 + 18, 51200), // 0.5 %
        metric('Tab', 22, 7.2, 51200), // born in the interval: 7.2 s = 0.2 %
        network(30, 3.6, 20480), // not in the baseline either: 0.1 %
    ];
    const u = summarizeMetrics(now, prev, HOUR);
    assert.deepEqual(u.types.map((t) => t.label), ['main', 'renderer', 'network'], 'the fixed order');
    const by = Object.fromEntries(u.types.map((t) => [t.label, t]));
    assert.ok(Math.abs(by.main.cpuPct - 1) < 1e-9);
    assert.ok(Math.abs(by.renderer.cpuPct - 0.7) < 1e-9);
    assert.equal(by.renderer.count, 2);
    assert.equal(by.renderer.memMb, 100);
    assert.ok(Math.abs(u.cpuPct - 1.8) < 1e-9);
    assert.equal(u.memMb, 100 + 100 + 20);
    // the next baseline: only the living processes (pid 21 is gone)
    assert.deepEqual([...u.samples.keys()].sort(), ['10:1010', '20:1020', '22:1022', '30:1030']);
});

test('summarizeMetrics — a reused pid with a new creation time is a new process; no cumulative → Electron\'s percent', () => {
    const prev = new Map([['10:999', 500]]);
    const u = summarizeMetrics([metric('Browser', 10, 36, 0)], prev, HOUR);
    assert.ok(Math.abs(u.cpuPct - 1) < 1e-9, 'not 36 - 500 → 0');
    const legacy = summarizeMetrics([{ type: 'GPU', pid: 5, cpu: { percentCPUUsage: 2.5 }, memory: { workingSetSize: 0 } }], new Map(), HOUR);
    assert.ok(Math.abs(legacy.cpuPct - 2.5) < 1e-9);
    assert.equal(legacy.samples.size, 0);
    assert.deepEqual(summarizeMetrics(null, new Map(), HOUR).types, []);
});

test('diffExecCommands — the counts of the interval, most frequent first, the unchanged left out', () => {
    const before = [{ cmd: 'ps', count: 10 }, { cmd: 'flatpak ps', count: 10 }, { cmd: 'pactl list', count: 3 }];
    const after = [{ cmd: 'ps', count: 910 }, { cmd: 'flatpak ps', count: 910 }, { cmd: 'pactl list', count: 3 }, { cmd: 'bluetoothctl info', count: 120 }];
    assert.deepEqual(diffExecCommands(before, after), [
        { cmd: 'flatpak ps', count: 900 }, { cmd: 'ps', count: 900 }, { cmd: 'bluetoothctl info', count: 120 },
    ]);
    assert.deepEqual(diffExecCommands(undefined, [{ cmd: 'a', count: 1 }]), [{ cmd: 'a', count: 1 }]);
});

test('childCpuSecondsFromStat — cutime + cstime of /proc/<pid>/stat, a comm with spaces and parens included', () => {
    const stat = '4242 (electron (x) y) S 1 4242 4242 0 -1 4194560 100 200 0 0 350 120 1234 566 20 0 30 0 5000 0 0';
    assert.equal(childCpuSecondsFromStat(stat), 18);
    assert.equal(childCpuSecondsFromStat(''), null);
});

test('formatResourceLine — one line: CPU and RSS per type, the commands with a rate, the children\'s CPU', () => {
    const usage = summarizeMetrics([metric('Browser', 1, 36, 112640), metric('GPU', 2, 0.36, 66560)], new Map(), HOUR);
    const line = formatResourceLine({
        intervalMs: HOUR, usage, childCpuPct: 0.9,
        spawned: [{ cmd: 'ps', count: 900 }, { cmd: 'flatpak ps', count: 900 }, { cmd: 'a', count: 3 }, { cmd: 'b', count: 2 },
            { cmd: 'c', count: 1 }, { cmd: 'd', count: 1 }],
    });
    assert.equal(line, '[resources] last 60 min: CPU 1.0% of one core (main 1.0, gpu 0.01) · RSS 175 MB (main 110, gpu 65)'
        + ' · external commands 1807 = 30.1/min (ps 900, flatpak ps 900, a 3, b 2, c 1), their CPU 0.9%');
    const quiet = formatResourceLine({ intervalMs: HOUR, usage, spawned: [], childCpuPct: null });
    assert.match(quiet, /external commands 0 = 0\.0\/min$/);
});

test('createResourceLog — baseline at start, then one line per tick over the interval since the previous sample', async () => {
    let clock = 0;
    let cum = 10;
    let spawned = [{ cmd: 'ps', count: 5 }];
    let child = 2;
    const lines = [];
    const rl = createResourceLog({
        log: (m) => lines.push(m), now: () => clock,
        getAppMetrics: () => [metric('Browser', 1, cum, 1024)],
        getExecStats: () => ({ total: 0, since: 0, elapsedMs: 0, commands: spawned }),
        readChildCpuSeconds: async () => child,
        intervalMs: HOUR,
    });
    rl.start();
    await new Promise((r) => setImmediate(r)); // the baseline is asynchronous
    clock = HOUR; cum = 10 + 72; spawned = [{ cmd: 'ps', count: 905 }]; child = 2 + 36;
    await rl.tick();
    rl.stop();
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^\[resources\] last 60 min: CPU 2\.0% of one core \(main 2\.0\)/);
    assert.match(lines[0], /external commands 900 = 15\.0\/min \(ps 900\), their CPU 1\.0%$/);
});

test('createResourceLog — a failing source is logged, never thrown; the timer does not keep the process alive', async () => {
    const lines = [];
    const rl = createResourceLog({
        log: (m) => lines.push(m), getAppMetrics: () => { throw new Error('no metrics'); },
        readChildCpuSeconds: async () => null,
    });
    await rl.tick();
    assert.deepEqual(lines, ['[resources] sample failed: no metrics']);
    // an `unref()`-ed timer is not an active resource
    const refTimers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    const before = refTimers();
    rl.start();
    assert.equal(refTimers(), before);
    rl.stop();
});

test('the interval comes from lib/timings.js (hourly)', () => {
    assert.equal(timings.RESOURCE_LOG_INTERVAL_MS, HOUR);
});
