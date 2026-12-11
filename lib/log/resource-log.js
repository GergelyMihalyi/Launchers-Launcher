// @ts-check
'use strict';

// The periodic `[resources]` log line of the main process: CPU and memory per Electron process type (`app.getAppMetrics()`, injected —
// this module does not require Electron) plus the external commands spawned in the interval and the CPU their processes used.
// Background and how to read it: docs/dev/infrastructure.md#diagnostics-log-startup-timeline-format-drift

const fs = require('fs');
const { RESOURCE_LOG_INTERVAL_MS } = require('../timings.js');
const { getExecStats: defaultGetExecStats, logError } = require('../exec.js');
const { parseProcStat } = require('../proc/proc-stat.js');

// How many commands the line names (the most frequent ones of the interval).
const TOP_COMMANDS = 5;
// `/proc/<pid>/stat` counts CPU time in USER_HZ ticks — 100 on every Linux architecture the launcher runs on.
const USER_HZ = 100;
// Electron's `ProcessMetric.type` → the label (the same words as tools/measure-resources); a utility process is named by its service.
const TYPE_LABELS = { Browser: 'main', Tab: 'renderer', GPU: 'gpu', Zygote: 'zygote' };
// The order of the line's groups (stable from hour to hour, so two lines compare at a glance); the rest follows alphabetically.
const LABEL_ORDER = ['main', 'renderer', 'gpu', 'network', 'audio', 'zygote'];

/**
 * @typedef {{ type: string, pid: number, creationTime?: number, name?: string, serviceName?: string,
 *   cpu: { percentCPUUsage: number, cumulativeCPUUsage?: number }, memory: { workingSetSize: number } }} ProcessMetricLike
 * @typedef {{ label: string, count: number, cpuPct: number, memMb: number }} TypeUsage
 */

/** The label of one process: main / renderer / gpu / zygote, a utility by its service (network, audio …). @param {ProcessMetricLike} m */
function processLabel(m) {
    if (TYPE_LABELS[m.type]) return TYPE_LABELS[m.type];
    if (m.type === 'Utility') {
        const svc = /^(\w+)\.mojom\./.exec(String(m.serviceName || ''));
        return svc ? svc[1].toLowerCase() : 'utility';
    }
    return String(m.type || 'other').toLowerCase().replace(/\s+/g, '-');
}

const sampleKey = (m) => `${m.pid}:${m.creationTime || 0}`;
const labelRank = (l) => (LABEL_ORDER.includes(l) ? LABEL_ORDER.indexOf(l) : LABEL_ORDER.length);

/**
 * CPU and memory per process type over the interval. CPU = the delta of each process's cumulative CPU time against the previous sample
 * (a process new since then counts whole: it was born inside the interval); without `cumulativeCPUUsage` Electron's own
 * `percentCPUUsage` (since the last `getAppMetrics()` of anyone). A process that ended inside the interval is missing.
 * @param {ProcessMetricLike[]} metrics @param {Map<string, number>} prev cumulative CPU seconds by `pid:creationTime`
 * @param {number} intervalMs
 * @returns {{ types: TypeUsage[], cpuPct: number, memMb: number, samples: Map<string, number> }}
 */
function summarizeMetrics(metrics, prev, intervalMs) {
    const seconds = Math.max(intervalMs, 1) / 1000;
    /** @type {Map<string, TypeUsage>} */
    const byLabel = new Map();
    const samples = new Map();
    for (const m of Array.isArray(metrics) ? metrics : []) {
        const label = processLabel(m);
        const t = byLabel.get(label) || { label, count: 0, cpuPct: 0, memMb: 0 };
        const cum = m.cpu && m.cpu.cumulativeCPUUsage;
        let cpuSec;
        if (typeof cum === 'number') {
            samples.set(sampleKey(m), cum);
            cpuSec = Math.max(0, cum - (prev.get(sampleKey(m)) || 0));
        } else {
            cpuSec = ((m.cpu && m.cpu.percentCPUUsage) || 0) / 100 * seconds;
        }
        t.count++;
        t.cpuPct += cpuSec / seconds * 100;
        t.memMb += ((m.memory && m.memory.workingSetSize) || 0) / 1024;
        byLabel.set(label, t);
    }
    const types = [...byLabel.values()].sort((a, b) => labelRank(a.label) - labelRank(b.label) || a.label.localeCompare(b.label));
    return {
        types,
        cpuPct: types.reduce((s, t) => s + t.cpuPct, 0),
        memMb: types.reduce((s, t) => s + t.memMb, 0),
        samples,
    };
}

/**
 * The commands spawned between two `getExecStats().commands` lists, the most frequent first.
 * @param {Array<{ cmd: string, count: number }>} before @param {Array<{ cmd: string, count: number }>} after
 */
function diffExecCommands(before, after) {
    const old = new Map((before || []).map((c) => [c.cmd, c.count]));
    return (after || []).map((c) => ({ cmd: c.cmd, count: c.count - (old.get(c.cmd) || 0) }))
        .filter((c) => c.count > 0)
        .sort((a, b) => b.count - a.count || a.cmd.localeCompare(b.cmd));
}

/** The reaped children's CPU seconds (`cutime + cstime`) from a `/proc/<pid>/stat` text; `null` if unreadable. @param {string} text */
function childCpuSecondsFromStat(text) {
    const st = parseProcStat(text);
    return st && st.cutime !== null && st.cstime !== null ? (st.cutime + st.cstime) / USER_HZ : null;
}

async function readOwnChildCpuSeconds() {
    try {
        return childCpuSecondsFromStat(await fs.promises.readFile('/proc/self/stat', 'utf8'));
    } catch {
        return null;
    }
}

const pct = (n) => n.toFixed(n > 0 && n < 0.1 ? 2 : 1);

/**
 * The log line. `childCpuPct` = the CPU of the reaped child processes (the external commands — and a game that ended in the interval).
 * @param {{ intervalMs: number, usage: { types: TypeUsage[], cpuPct: number, memMb: number },
 *   spawned: Array<{ cmd: string, count: number }>, childCpuPct?: number|null }} p
 */
function formatResourceLine({ intervalMs, usage, spawned, childCpuPct = null }) {
    const minutes = Math.max(1, Math.round(intervalMs / 60000));
    const cpu = usage.types.map((t) => `${t.label} ${pct(t.cpuPct)}`).join(', ');
    const mem = usage.types.map((t) => `${t.label} ${Math.round(t.memMb)}`).join(', ');
    const total = spawned.reduce((s, c) => s + c.count, 0);
    const top = spawned.slice(0, TOP_COMMANDS).map((c) => `${c.cmd} ${c.count}`).join(', ');
    const rate = (total / (Math.max(intervalMs, 1) / 60000)).toFixed(1);
    const children = childCpuPct == null ? '' : `, their CPU ${pct(childCpuPct)}%`;
    return `[resources] last ${minutes} min: CPU ${pct(usage.cpuPct)}% of one core (${cpu}) · RSS ${Math.round(usage.memMb)} MB (${mem})`
        + ` · external commands ${total} = ${rate}/min${top ? ` (${top})` : ''}${children}`;
}

/**
 * The hourly `[resources]` line. `start()` takes the baseline and an `unref()`-ed interval timer; `tick()` writes one line (never throws).
 * @param {{ getAppMetrics: () => ProcessMetricLike[], log: (msg: string) => void, getExecStats?: typeof defaultGetExecStats,
 *   intervalMs?: number, now?: () => number, readChildCpuSeconds?: () => Promise<number|null> }} deps
 */
function createResourceLog({
    getAppMetrics, log, getExecStats = defaultGetExecStats, intervalMs = RESOURCE_LOG_INTERVAL_MS, now = () => performance.now(),
    readChildCpuSeconds = readOwnChildCpuSeconds,
}) {
    let prevAt = now();
    /** @type {Map<string, number>} */
    let prevSamples = new Map();
    let prevCommands = [];
    /** @type {number|null} */
    let prevChildSec = null;
    let timer = null;

    async function takeSample() {
        const at = now();
        const metrics = getAppMetrics();
        const commands = getExecStats().commands;
        const childSec = await readChildCpuSeconds();
        return { at, metrics, commands, childSec };
    }

    async function tick() {
        try {
            const s = await takeSample();
            const intervalMs = Math.max(1, s.at - prevAt);
            const usage = summarizeMetrics(s.metrics, prevSamples, intervalMs);
            const childCpuPct = s.childSec != null && prevChildSec != null
                ? Math.max(0, s.childSec - prevChildSec) / (intervalMs / 1000) * 100 : null;
            log(formatResourceLine({ intervalMs, usage, spawned: diffExecCommands(prevCommands, s.commands), childCpuPct }));
            prevAt = s.at;
            prevSamples = usage.samples;
            prevCommands = s.commands;
            prevChildSec = s.childSec;
        } catch (err) {
            logError(log, '[resources] sample failed', err);
        }
    }

    function start() {
        if (timer) return;
        // The baseline: what the processes have used so far does not belong to the first interval.
        takeSample().then((s) => {
            prevAt = s.at;
            prevSamples = summarizeMetrics(s.metrics, new Map(), 1).samples;
            prevCommands = s.commands;
            prevChildSec = s.childSec;
        }).catch((err) => logError(log, '[resources] baseline failed', err));
        timer = setInterval(() => { tick(); }, intervalMs);
        timer.unref();
    }

    function stop() {
        if (timer) clearInterval(timer);
        timer = null;
    }

    return { start, stop, tick };
}

module.exports = {
    createResourceLog, summarizeMetrics, diffExecCommands, formatResourceLine, childCpuSecondsFromStat, processLabel, TOP_COMMANDS,
};
