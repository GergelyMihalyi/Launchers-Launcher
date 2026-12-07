// @ts-check
'use strict';

// The process side of the controller force close (PS + Select held, lib/evdev-pads.js → launch-controller `forceCloseSession()`):
// which processes belong to the app launched from the launcher, and how to stop them. Two steps, the timing between them is the
// launch controller's (`LAUNCH_TIMINGS.forceCloseGraceMs`):
//   1. `terminate()` — SIGTERM, so the app can save/clean up like on a normal exit (an emulator may only flush SRAM/config then).
//      Flatpak: the processes INSIDE the sandbox (everything under the sandbox init, from `flatpak ps` `child-pid`) — NOT the outer
//      `bwrap`/`flatpak run` process: its death would SIGKILL the sandbox (bwrap `--die-with-parent`), i.e. no graceful exit.
//      Native: the spawned process AND all its descendants (a wrapper script dies on SIGTERM and would orphan the real app).
//   2. `forceKill()` — what survived the grace period: flatpak `flatpak kill <appId>`, native SIGKILL to the remaining processes.
// Process tree from `/proc` (`<pid>/stat` ppid) — host-visible PIDs, the sandboxed processes included. Never throws.
// Background: docs/dev/launching.md#force-close-combo-ps--select

const fs = require('fs');
const path = require('path');

/**
 * `/proc/<pid>/stat` → `{ comm, ppid }`, or null. The comm may contain spaces/parentheses, so the fields are counted from the LAST `)`.
 * @param {string} text
 * @returns {{ comm: string, ppid: number } | null}
 */
function parseProcStat(text) {
    const s = String(text || '');
    const open = s.indexOf('(');
    const close = s.lastIndexOf(')');
    if (open < 0 || close < open) return null;
    const rest = s.slice(close + 2).split(' '); // state ppid pgrp …
    const ppid = Number(rest[1]);
    if (!Number.isInteger(ppid) || ppid < 0) return null;
    return { comm: s.slice(open + 1, close), ppid };
}

/**
 * @param {string} [procRoot]
 * @returns {Map<number, { comm: string, ppid: number }>}
 */
function readProcessTable(procRoot = '/proc') {
    /** @type {Map<number, { comm: string, ppid: number }>} */
    const table = new Map();
    let names;
    try { names = fs.readdirSync(procRoot); } catch { return table; }
    for (const n of names) {
        if (!/^\d+$/.test(n)) continue;
        try {
            const st = parseProcStat(fs.readFileSync(path.join(procRoot, n, 'stat'), 'utf8'));
            if (st) table.set(Number(n), st);
        } catch {
            // exited meanwhile
        }
    }
    return table;
}

/**
 * All descendants of `rootPid` (breadth first, without `rootPid` itself).
 * @param {Map<number, { ppid: number }>} table
 * @param {number} rootPid
 * @returns {number[]}
 */
function descendantPids(table, rootPid) {
    /** @type {Map<number, number[]>} */
    const children = new Map();
    for (const [pid, { ppid }] of table) {
        const list = children.get(ppid);
        if (list) list.push(pid); else children.set(ppid, [pid]);
    }
    const out = [];
    const seen = new Set([rootPid]);
    const queue = [rootPid];
    while (queue.length) {
        const p = /** @type {number} */ (queue.shift());
        for (const c of children.get(p) || []) {
            if (seen.has(c)) continue;
            seen.add(c);
            out.push(c);
            queue.push(c);
        }
    }
    return out;
}

/**
 * @param {Object} deps
 * @param {(msg: string) => void} deps.log
 * @param {() => Promise<{ appId: string, pid: number, childPid: number }[]>} deps.listFlatpakSandboxes
 * @param {(appId: string) => Promise<boolean>} deps.killFlatpakApp
 * @param {() => Map<number, { comm: string, ppid: number }>} [deps.readTable]
 * @param {(pid: number, signal: string) => void} [deps.kill]
 */
function createForceClose(deps) {
    const {
        log, listFlatpakSandboxes, killFlatpakApp,
        readTable = () => readProcessTable(),
        kill = (pid, signal) => { process.kill(pid, signal); },
    } = deps;

    /** @param {number[]} pids @param {string} signal @returns {number} how many got the signal */
    function signalAll(pids, signal) {
        let n = 0;
        for (const pid of pids) {
            try { kill(pid, signal); n++; } catch { /* already exited (ESRCH) */ }
        }
        return n;
    }

    /**
     * Step 1 — SIGTERM. `targets` (pid + comm at signalling time) goes back into `forceKill()`, so a PID reused meanwhile is not hit.
     * @param {{ pid: number, flatpakId: string|null }} target  `pid` = the spawned process (`flatpak run` → the outer bwrap)
     * @returns {Promise<{ method: 'sigterm' | 'flatpak-kill' | 'none', targets: { pid: number, comm: string }[] }>}
     */
    async function terminate({ pid, flatpakId }) {
        const table = readTable();
        let pids;
        if (flatpakId) {
            const sandboxes = await listFlatpakSandboxes();
            // Our own instance by its outer PID; if that does not match (flatpak did not exec bwrap), every instance of the app id.
            let inits = sandboxes.filter((s) => s.pid === pid).map((s) => s.childPid);
            if (!inits.length) inits = sandboxes.filter((s) => s.appId === flatpakId).map((s) => s.childPid);
            pids = inits.flatMap((init) => descendantPids(table, init));
            if (!pids.length) {
                // No sandbox found / nothing under its init — nothing to terminate gracefully, straight to the hard stop.
                log(`Force close: no process found in the ${flatpakId} sandbox — flatpak kill`);
                await killFlatpakApp(flatpakId);
                return { method: 'flatpak-kill', targets: [] };
            }
        } else {
            pids = [pid, ...descendantPids(table, pid)];
        }
        const targets = pids.map((p) => ({ pid: p, comm: (table.get(p) || { comm: '' }).comm }));
        const n = signalAll(pids, 'SIGTERM');
        log(`Force close: SIGTERM → ${n} process(es): ${targets.map((t) => `${t.comm || '?'}[${t.pid}]`).join(', ')}`);
        return { method: n ? 'sigterm' : 'none', targets };
    }

    /**
     * Step 2 — after the grace period. Flatpak: `flatpak kill` (only while our spawned process still runs — the caller decides).
     * Native: SIGKILL to the step-1 targets still alive WITH THE SAME comm, plus the current descendants of the spawned process.
     * @param {{ pid: number, flatpakId: string|null, targets: { pid: number, comm: string }[], childAlive: boolean }} target
     * @returns {Promise<number>} how many processes were killed (flatpak: 1 / 0)
     */
    async function forceKill({ pid, flatpakId, targets, childAlive }) {
        if (flatpakId) {
            if (!childAlive) return 0;
            log(`Force close: ${flatpakId} still running — flatpak kill`);
            return (await killFlatpakApp(flatpakId)) ? 1 : 0;
        }
        const table = readTable();
        const pids = new Set(targets.filter((t) => {
            const now = table.get(t.pid);
            return now && now.comm === t.comm;
        }).map((t) => t.pid));
        if (childAlive) {
            pids.add(pid);
            for (const d of descendantPids(table, pid)) pids.add(d);
        }
        if (!pids.size) return 0;
        const n = signalAll([...pids], 'SIGKILL');
        log(`Force close: SIGKILL → ${n} process(es) still running after the grace period`);
        return n;
    }

    return { terminate, forceKill };
}

module.exports = { parseProcStat, readProcessTable, descendantPids, createForceClose };
