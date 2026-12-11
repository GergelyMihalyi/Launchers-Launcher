// @ts-check
'use strict';

// One `/proc/<pid>/stat` line, parsed — `<pid> (<comm>) <state> <ppid> … <starttime> …`: the comm may hold spaces and parentheses, hence
// the LAST `)` — and whether a PID is still the process it was: its start time (field 22, clock ticks since boot) differs for a reused
// PID. The one stat parser of main (the running detection, the force close's process tree, the session handoff, the Steam client's PID,
// the resource log). Background: docs/dev/infrastructure.md#reading-proc

const fs = require('fs');
const path = require('path');

/** @param {string | undefined} field */
const tickCount = (field) => (/^\d+$/.test(field || '') ? Number(field) : null);

/**
 * @param {string} text
 * @returns {{ comm: string, state: string, ppid: number | null, starttime: string | null, cutime: number | null,
 *   cstime: number | null } | null}
 */
function parseProcStat(text) {
    const s = String(text || '');
    const open = s.indexOf('(');
    const close = s.lastIndexOf(')');
    if (open < 0 || close < open) return null;
    const rest = s.slice(close + 2).split(' '); // from field 3: state ppid pgrp … — field N is rest[N - 3]
    const ppid = Number(rest[1]);
    return {
        comm: s.slice(open + 1, close),
        state: rest[0] || '',
        ppid: Number.isInteger(ppid) && ppid >= 0 ? ppid : null,
        starttime: /^\d+$/.test(rest[19] || '') ? rest[19] : null, // field 22, kept as text (a 64-bit tick count)
        cutime: tickCount(rest[13]), // field 16: the reaped children's user CPU, in USER_HZ ticks
        cstime: tickCount(rest[14]), // field 17: … their system CPU
    };
}

/** A live (not zombie / dead) process's parsed stat, or null (gone). @param {number} pid @param {string} [procRoot] */
function readProcStat(pid, procRoot = '/proc') {
    try {
        const st = parseProcStat(fs.readFileSync(path.join(procRoot, String(pid), 'stat'), 'utf8'));
        return st && st.state !== 'Z' && st.state !== 'X' ? st : null;
    } catch {
        return null;
    }
}

/** A live (not zombie) process's start time, or null. @param {number} pid @param {string} [procRoot] @returns {string | null} */
function procStartTime(pid, procRoot = '/proc') {
    const st = readProcStat(pid, procRoot);
    return st ? st.starttime : null;
}

/** Is `pid` still alive AND the same process (its start time)? @param {number} pid @param {string} starttime @param {string} [procRoot] */
function isSameProcess(pid, starttime, procRoot = '/proc') {
    return !!starttime && procStartTime(pid, procRoot) === starttime;
}

module.exports = { parseProcStat, readProcStat, procStartTime, isSameProcess };
