// @ts-check
'use strict';

// Every process of the machine (or of one user) from `/proc/<pid>/stat` — the one walk of /proc in main, without a `ps` spawn (~22 ms
// CPU a call; the walk ~3–5 ms, measured 2026-12-08). The force close builds its process tree from it, the running detection its
// `<pid> <comm>` list. Background: docs/dev/infrastructure.md#reading-proc

const fs = require('fs');
const path = require('path');
const { parseProcStat } = require('./proc-stat.js');

/**
 * The processes with their comm, state and parent; a process that exits during the walk is skipped. `uid`: only the processes of
 * that user (the owner of `/proc/<pid>`). /proc unreadable → null. Never throws.
 * @param {{ procRoot?: string, uid?: number }} [opts]
 * @returns {Array<{ pid: number, comm: string, state: string, ppid: number | null }> | null}
 */
function listProcesses({ procRoot = '/proc', uid } = {}) {
    let names;
    try { names = fs.readdirSync(procRoot); } catch { return null; }
    const out = [];
    for (const name of names) {
        if (!/^\d+$/.test(name)) continue;
        try {
            if (uid !== undefined && fs.statSync(path.join(procRoot, name)).uid !== uid) continue;
            const st = parseProcStat(fs.readFileSync(path.join(procRoot, name, 'stat'), 'utf8'));
            if (st) out.push({ pid: Number(name), comm: st.comm, state: st.state, ppid: st.ppid });
        } catch {
            // exited meanwhile
        }
    }
    return out;
}

module.exports = { listProcesses };
