'use strict';

// Parsers of the /proc files the resource measurement reads (`stat`, `cmdline`, `smaps_rollup`, a DRM `fdinfo`) — pure functions on
// the file text, no I/O. Field numbers: proc(5).

/**
 * @typedef {{ pid: number, comm: string, state: string, ppid: number, utime: number, stime: number, cutime: number, cstime: number,
 *   starttime: number }} ProcStat  CPU times and `starttime` in clock ticks (`getconf CLK_TCK`)
 */

/**
 * `/proc/<pid>/stat` (or `/proc/<pid>/task/<tid>/stat`). The `comm` may hold spaces and parentheses, so the fields are counted from the
 * LAST `)`. `null` for an unparsable text.
 * @param {string} text @returns {ProcStat|null}
 */
function parseStat(text) {
    const s = String(text || '');
    const open = s.indexOf('(');
    const close = s.lastIndexOf(')');
    if (open < 0 || close < open) return null;
    // after the `(comm)`: [0] = state (field 3), [1] = ppid (4), [11] = utime (14), [12] = stime (15), [13] = cutime (16),
    // [14] = cstime (17), [19] = starttime (22)
    const f = s.slice(close + 2).trim().split(/\s+/);
    const n = (i) => Number(f[i]);
    const pid = Number(s.slice(0, open).trim());
    if (!Number.isInteger(pid) || f.length < 20 || [1, 11, 12, 13, 14, 19].some((i) => !Number.isFinite(n(i)))) return null;
    return {
        pid, comm: s.slice(open + 1, close), state: f[0], ppid: n(1),
        utime: n(11), stime: n(12), cutime: n(13), cstime: n(14), starttime: n(19),
    };
}

/**
 * `/proc/<pid>/cmdline`: NUL-separated arguments (empty for a zombie / kernel thread). **Chromium rewrites the command line of all its
 * processes, the main one included** (setproctitle): one space-joined string instead of separate arguments — that is split on spaces
 * (a path with a space in it is then cut, a known limit). @param {string} text @returns {string[]}
 */
function parseCmdline(text) {
    const parts = String(text || '').split('\0');
    if (parts.length && parts[parts.length - 1] === '') parts.pop();
    if (parts.length === 1 && parts[0].includes(' ')) return parts[0].split(' ').filter(Boolean);
    return parts;
}

/** The `Pss:` of `/proc/<pid>/smaps_rollup` in kB (shared pages divided among their users); `null` if absent. @param {string} text */
function parsePssKb(text) {
    const m = /^Pss:\s+(\d+)\s*kB/m.exec(String(text || ''));
    return m ? Number(m[1]) : null;
}

const UNIT_KIB = { '': 1 / 1024, B: 1 / 1024, KIB: 1, MIB: 1024, GIB: 1024 * 1024 };

/**
 * One DRM file descriptor's `/proc/<pid>/fdinfo/<fd>`: `{ clientId, vramKib, gttKib }`, `null` when it is not a DRM client.
 * `drm-memory-<region>` is amdgpu's resident size (the kernel's generic `drm-resident-<region>` is the fallback).
 * @param {string} text @returns {{ clientId: string, vramKib: number|null, gttKib: number|null }|null}
 */
function parseDrmFdinfo(text) {
    /** @type {Record<string, string>} */
    const kv = {};
    for (const line of String(text || '').split('\n')) {
        const m = /^(drm-[\w-]+):\s*(.*)$/.exec(line);
        if (m) kv[m[1]] = m[2].trim();
    }
    if (!kv['drm-client-id']) return null;
    const kib = (key) => {
        const m = /^(\d+)\s*([a-z]*)$/i.exec(kv[key] || '');
        if (!m) return null;
        const unit = UNIT_KIB[m[2].toUpperCase()];
        return unit === undefined ? null : Number(m[1]) * unit;
    };
    const region = (r) => {
        const memory = kib(`drm-memory-${r}`);
        return memory != null ? memory : kib(`drm-resident-${r}`);
    };
    return { clientId: kv['drm-client-id'], vramKib: region('vram'), gttKib: region('gtt') };
}

/**
 * The GPU memory of one process from all its fdinfo texts: every DRM client counted ONCE (a process often holds several descriptors of
 * the same client). `null` when it has no DRM client or the driver reports no memory (→ "n/a").
 * @param {string[]} texts @returns {{ vramMib: number, gttMib: number, clients: number }|null}
 */
function sumDrmMemory(texts) {
    const clients = new Map();
    for (const t of texts) {
        const c = parseDrmFdinfo(t);
        if (c && !clients.has(c.clientId)) clients.set(c.clientId, c);
    }
    const all = [...clients.values()];
    if (!all.some((c) => c.vramKib != null || c.gttKib != null)) return null;
    const sum = (k) => all.reduce((s, c) => s + (c[k] || 0), 0) / 1024;
    return { vramMib: sum('vramKib'), gttMib: sum('gttKib'), clients: all.length };
}

module.exports = { parseStat, parseCmdline, parsePssKb, parseDrmFdinfo, sumDrmMemory };
