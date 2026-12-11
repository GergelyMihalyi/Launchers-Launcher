'use strict';

// The resource report of one measurement window: CPU % of one core per process (the utime + stime delta of two /proc snapshots), PSS,
// GPU memory, the CPU of the reaped child processes, the excluded and orphaned processes — built and formatted as a table or JSON.
// Pure, no I/O (the reading is measure-resources.js).

const { collectTree, findOrphanHelpers, processLabel } = require('./process-tree.js');

/** @typedef {import('./process-tree.js').Proc} Proc */
/** @typedef {import('./proc-parse.js').ProcStat} ProcStat */

// How many of a process's busiest threads `--threads` lists.
const TOP_THREADS = 3;

const ticksOf = (s) => s.utime + s.stime;

/**
 * The CPU ticks a process (or thread) used inside the window: against its `before` sample when that is the same process (same
 * `starttime` — a pid can be reused), else everything since it started (it was born inside the window).
 * @param {ProcStat} after @param {ProcStat|undefined} before
 */
function ticksInWindow(after, before) {
    return before && before.starttime === after.starttime ? Math.max(0, ticksOf(after) - ticksOf(before)) : ticksOf(after);
}

/**
 * @param {{ before: Map<number, Proc>, after: Map<number, Proc>, mainPid: number, seconds: number, clkTck: number,
 *   pssKb?: Map<number, number|null>, gpu?: Map<number, { vramMib: number, gttMib: number, clients: number }|null>,
 *   threadsBefore?: Map<number, Map<number, ProcStat>>, threadsAfter?: Map<number, Map<number, ProcStat>>,
 *   app?: { electron?: string|null, appDir?: string|null } }} p
 */
function buildReport({ before, after, mainPid, seconds, clkTck, pssKb = new Map(), gpu = new Map(), threadsBefore, threadsAfter, app = {} }) {
    const pctOf = (ticks) => ticks / clkTck / seconds * 100;
    const mb = (kb) => (kb == null ? null : kb / 1024);
    const { included, excluded } = collectTree(after, mainPid);
    const processes = included.map((p) => {
        const row = {
            pid: p.pid, ppid: p.ppid, label: processLabel(p.argv),
            cpuPct: pctOf(ticksInWindow(p, before.get(p.pid))), pssMb: mb(pssKb.get(p.pid)),
        };
        if (threadsAfter && threadsAfter.has(p.pid)) {
            const old = (threadsBefore && threadsBefore.get(p.pid)) || new Map();
            row.threads = [...threadsAfter.get(p.pid).values()]
                .map((t) => ({ tid: t.pid, comm: t.comm, cpuPct: pctOf(ticksInWindow(t, old.get(t.pid))) }))
                .filter((t) => t.cpuPct > 0)
                .sort((a, b) => b.cpuPct - a.cpuPct)
                .slice(0, TOP_THREADS);
        }
        return row;
    });
    const stillThere = new Set(processes.map((p) => p.pid));
    const ended = collectTree(before, mainPid).included
        .filter((p) => !stillThere.has(p.pid))
        .map((p) => ({ pid: p.pid, label: processLabel(p.argv) }));
    const mainBefore = before.get(mainPid);
    const mainAfter = after.get(mainPid);
    const reaped = mainBefore && mainAfter ? (mainAfter.cutime + mainAfter.cstime) - (mainBefore.cutime + mainBefore.cstime) : null;
    const gpuMemory = processes.filter((p) => p.label === 'gpu-process')
        .map((p) => ({ pid: p.pid, ...(gpu.get(p.pid) || { vramMib: null, gttMib: null, clients: 0 }) }));
    return {
        mainPid, electron: app.electron || null, appDir: app.appDir || null, windowSeconds: seconds, clkTck,
        processes,
        total: {
            cpuPct: processes.reduce((s, p) => s + p.cpuPct, 0),
            pssMb: processes.some((p) => p.pssMb == null) ? null : processes.reduce((s, p) => s + p.pssMb, 0),
        },
        reapedChildrenCpuPct: reaped == null ? null : pctOf(Math.max(0, reaped)),
        gpuMemory, ended, excluded,
        orphans: findOrphanHelpers(after).map((o) => ({ ...o, pssMb: mb(pssKb.get(o.pid)) })),
    };
}

const fmtPct = (n) => (n == null ? 'n/a' : n.toFixed(2));
const fmtMb = (n) => (n == null ? 'n/a' : n.toFixed(1));

/** The readable form. @param {ReturnType<typeof buildReport>} r */
function formatReport(r) {
    const lines = [];
    lines.push(`Launchers Launcher resource use — main PID ${r.mainPid}, window ${r.windowSeconds.toFixed(1)} s (CPU % = of one core)`);
    if (r.appDir || r.electron) lines.push(`  app: ${r.appDir || '?'}   electron: ${r.electron || '?'}`);
    lines.push('');
    const row = (pid, label, cpu, pss) => `  ${String(pid).padEnd(8)} ${label.padEnd(20)} ${cpu.padStart(7)} ${pss.padStart(9)}`;
    lines.push(row('PID', 'PROCESS', 'CPU %', 'PSS MB'));
    for (const p of r.processes) {
        lines.push(row(p.pid, p.label, fmtPct(p.cpuPct), fmtMb(p.pssMb)));
        for (const t of p.threads || []) lines.push(`             ↳ ${`${t.comm} (${t.tid})`.padEnd(26)} ${fmtPct(t.cpuPct).padStart(7)}`);
    }
    lines.push(row('', '─'.repeat(20), '─'.repeat(7), '─'.repeat(9)));
    lines.push(row('', 'total', fmtPct(r.total.cpuPct), fmtMb(r.total.pssMb)));
    lines.push('');
    lines.push(`Reaped child processes: ${fmtPct(r.reapedChildrenCpuPct)} % — the delta of main's cutime + cstime: the external commands it ran`
        + ' (ps, flatpak, pactl …); a launched program that exited during the window lands here too.');
    if (!r.gpuMemory.length) lines.push('GPU memory: n/a (no gpu-process)');
    for (const g of r.gpuMemory) {
        lines.push(g.vramMib == null && g.gttMib == null
            ? `GPU memory (gpu-process ${g.pid}): n/a (no drm-memory-* in its fdinfo)`
            : `GPU memory (gpu-process ${g.pid}): VRAM ${fmtMb(g.vramMib)} MiB, GTT ${fmtMb(g.gttMib)} MiB (${g.clients} DRM client${g.clients === 1 ? '' : 's'})`);
    }
    if (r.ended.length) lines.push(`Ended during the window (not counted): ${r.ended.map((p) => `${p.pid} ${p.label}`).join(', ')}`);
    lines.push(`Excluded (children of main that are not Electron helpers — a launched game / launcher / command, with their subtrees): ${r.excluded.length
        ? r.excluded.map((e) => `${e.pid} ${e.cmd}${e.descendants ? ` (+${e.descendants})` : ''}`).join(', ') : 'none'}`);
    lines.push(`Orphaned Electron helpers (no Electron main above them): ${r.orphans.length
        ? r.orphans.map((o) => `${o.pid} ${o.label} under ${o.parent} (${o.ppid}), PSS ${o.pssMb == null ? 'n/a' : `${fmtMb(o.pssMb)} MB`}`).join('; ')
        : 'none'}`);
    return lines.join('\n');
}

module.exports = { buildReport, formatReport, ticksInWindow, TOP_THREADS };
