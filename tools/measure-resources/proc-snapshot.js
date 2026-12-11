'use strict';

// Reads /proc into the plain objects the pure parts work on (proc-parse.js, process-tree.js) — a thin I/O layer. `root` is `/proc`
// (a fixture folder in the tests). A file that cannot be read (the process ended, another user's) is simply missing from the result.

const fs = require('fs');
const path = require('path');
const { parseStat, parseCmdline, parsePssKb, sumDrmMemory } = require('./proc-parse.js');
const { electronMainApp, appDirOf } = require('./process-tree.js');

/** @typedef {import('./process-tree.js').Proc} Proc */

/** @param {string} file */
function readText(file) {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch {
        return null;
    }
}

/** @param {string} dir */
function listDir(dir) {
    try {
        return fs.readdirSync(dir);
    } catch {
        return [];
    }
}

/** Every process: stat + command line. @param {string} root @returns {Map<number, Proc>} */
function readSnapshot(root) {
    /** @type {Map<number, Proc>} */
    const procs = new Map();
    for (const name of listDir(root)) {
        if (!/^\d+$/.test(name)) continue;
        const stat = parseStat(readText(path.join(root, name, 'stat')) || '');
        if (!stat) continue;
        procs.set(stat.pid, { ...stat, argv: parseCmdline(readText(path.join(root, name, 'cmdline')) || '') });
    }
    return procs;
}

/** The threads of the given processes: pid → (tid → stat). @param {string} root @param {number[]} pids */
function readThreads(root, pids) {
    const out = new Map();
    for (const pid of pids) {
        const tasks = new Map();
        for (const tid of listDir(path.join(root, String(pid), 'task'))) {
            const stat = parseStat(readText(path.join(root, String(pid), 'task', tid, 'stat')) || '');
            if (stat) tasks.set(stat.pid, stat);
        }
        out.set(pid, tasks);
    }
    return out;
}

/** PSS in kB per pid (`null` = unreadable). @param {string} root @param {number[]} pids */
function readPss(root, pids) {
    return new Map(pids.map((pid) => [pid, parsePssKb(readText(path.join(root, String(pid), 'smaps_rollup')) || '')]));
}

/** GPU memory of one process from its DRM file descriptors (`null` = none / not reported). @param {string} root @param {number} pid */
function readGpuMemory(root, pid) {
    const dir = path.join(root, String(pid), 'fdinfo');
    return sumDrmMemory(listDir(dir).map((fd) => readText(path.join(dir, fd)) || ''));
}

/**
 * The running Electron main processes whose app is the package `packageName` (the launcher: its own `node_modules` Electron running
 * its folder / `bootstrap.js`, wherever that folder is — a symlinked live install included).
 * @param {Map<number, Proc>} procs @param {string} root @param {string} packageName
 * @returns {Array<{ pid: number, electron: string, appDir: string }>}
 */
function findAppMains(procs, root, packageName) {
    const found = [];
    for (const p of procs.values()) {
        const app = electronMainApp(p.argv);
        if (!app || !app.appArg) continue;
        let cwd = '/';
        if (!path.isAbsolute(app.appArg)) {
            try { cwd = fs.readlinkSync(path.join(root, String(p.pid), 'cwd')); } catch { continue; }
        }
        const appDir = appDirOf(app.appArg, cwd);
        let name = null;
        try { name = JSON.parse(readText(path.join(appDir, 'package.json')) || 'null').name; } catch { name = null; }
        if (name === packageName) found.push({ pid: p.pid, electron: app.electron, appDir });
    }
    return found.sort((a, b) => a.pid - b.pid);
}

module.exports = { readSnapshot, readThreads, readPss, readGpuMemory, findAppMains };
