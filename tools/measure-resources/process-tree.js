'use strict';

// The launcher's process tree in a /proc snapshot: which process is an Electron main, which ones are its Electron helpers (labelled by
// `--type=`), which children are launched programs (left out of the measurement), and which helpers outlived their main (orphans).
// Pure functions on `Map<pid, Proc>`, no I/O.

const path = require('path');

/** @typedef {import('./proc-parse.js').ProcStat & { argv: string[] }} Proc */

// An Electron binary installed by npm (the launcher's own, in whatever folder it lives — the live install runs from a symlinked path).
const ELECTRON_BIN_RE = /(^|\/)node_modules\/electron\/dist\/electron$/;
// The crash reporter's helper has no `--type=`, but it is Electron's own process.
const CRASHPAD_BIN = 'chrome_crashpad_handler';

/** The value of a `--name=value` argument, `null` without it. @param {string[]} argv @param {string} name */
function argValue(argv, name) {
    const prefix = `--${name}=`;
    const a = argv.find((x) => x.startsWith(prefix));
    return a === undefined ? null : a.slice(prefix.length);
}

/** An Electron helper process (renderer, GPU, utility, zygote, crashpad) — NOT the main and not a launched program. @param {string[]} argv */
function isElectronHelper(argv) {
    return argValue(argv, 'type') !== null || (argv.length > 0 && path.basename(argv[0]) === CRASHPAD_BIN);
}

/** An npm-installed Electron's main process: `{ electron, appArg }` (the first non-option argument = the app), else `null`. @param {string[]} argv */
function electronMainApp(argv) {
    if (!argv.length || !ELECTRON_BIN_RE.test(argv[0]) || isElectronHelper(argv)) return null;
    const appArg = argv.slice(1).find((a) => !a.startsWith('-')) || null;
    return { electron: argv[0], appArg };
}

/** The app's folder from its argument: a `.js` entry file → its folder (`bootstrap.js`), else the folder itself. @param {string} appArg @param {string} cwd */
function appDirOf(appArg, cwd) {
    const abs = path.resolve(cwd || '/', appArg);
    return abs.endsWith('.js') ? path.dirname(abs) : abs;
}

/** The label of a process of the tree: main / renderer / gpu-process / `utility network` / zygote / crashpad. @param {string[]} argv */
function processLabel(argv) {
    const type = argValue(argv, 'type');
    if (type === null) return argv.length && path.basename(argv[0]) === CRASHPAD_BIN ? 'crashpad' : 'main';
    if (type === 'utility') {
        const sub = argValue(argv, 'utility-sub-type') || '';
        const svc = /^(\w+)\.mojom\./.exec(sub);
        return `utility ${svc ? svc[1] : (sub || '?')}`;
    }
    return type;
}

/** @param {Map<number, Proc>} procs @returns {Map<number, number[]>} ppid → child pids (sorted) */
function childrenIndex(procs) {
    /** @type {Map<number, number[]>} */
    const idx = new Map();
    for (const p of procs.values()) {
        if (!idx.has(p.ppid)) idx.set(p.ppid, []);
        idx.get(p.ppid).push(p.pid);
    }
    for (const list of idx.values()) list.sort((a, b) => a - b);
    return idx;
}

/** @param {number} pid @param {Map<number, number[]>} idx */
function descendantCount(pid, idx) {
    let n = 0;
    const stack = [...(idx.get(pid) || [])];
    while (stack.length) {
        n++;
        stack.push(...(idx.get(/** @type {number} */ (stack.pop())) || []));
    }
    return n;
}

/**
 * The measured tree under `mainPid`: the main + every Electron helper below it (`included`, in walk order); a child that is not an
 * Electron helper is a launched game / launcher / external command — `excluded` with the size of its subtree, never measured.
 * @param {Map<number, Proc>} procs @param {number} mainPid
 * @returns {{ included: Proc[], excluded: Array<{ pid: number, comm: string, cmd: string, descendants: number }> }}
 */
function collectTree(procs, mainPid) {
    const main = procs.get(mainPid);
    if (!main) return { included: [], excluded: [] };
    const idx = childrenIndex(procs);
    const included = [main];
    const excluded = [];
    const queue = [mainPid];
    while (queue.length) {
        for (const pid of idx.get(/** @type {number} */ (queue.shift())) || []) {
            const p = /** @type {Proc} */ (procs.get(pid));
            if (isElectronHelper(p.argv)) {
                included.push(p);
                queue.push(pid);
            } else {
                excluded.push({ pid, comm: p.comm, cmd: p.argv.length ? path.basename(p.argv[0]) : `[${p.comm}]`, descendants: descendantCount(pid, idx) });
            }
        }
    }
    return { included, excluded };
}

/**
 * npm-Electron helper processes with no Electron main among their ancestors — left behind by a killed / crashed instance (they keep
 * their memory; on 2026-12-06 one had kept ~165 MB for 1.5 h). `parent` = the process that adopted it (`systemd --user`).
 * @param {Map<number, Proc>} procs
 * @returns {Array<{ pid: number, ppid: number, label: string, parent: string }>}
 */
function findOrphanHelpers(procs) {
    const isMain = (p) => !!p && electronMainApp(p.argv) !== null;
    const out = [];
    for (const p of procs.values()) {
        if (!isElectronHelper(p.argv) || !p.argv.length) continue;
        const bin = p.argv[0];
        if (!ELECTRON_BIN_RE.test(bin) && !/(^|\/)node_modules\/electron\/dist\//.test(bin)) continue;
        let cur = procs.get(p.ppid);
        const seen = new Set([p.pid]);
        let hasMain = false;
        while (cur && !seen.has(cur.pid)) {
            if (isMain(cur)) { hasMain = true; break; }
            seen.add(cur.pid);
            cur = procs.get(cur.ppid);
        }
        if (hasMain) continue;
        const parent = procs.get(p.ppid);
        out.push({ pid: p.pid, ppid: p.ppid, label: processLabel(p.argv), parent: parent ? parent.comm : '?' });
    }
    return out.sort((a, b) => a.pid - b.pid);
}

module.exports = {
    ELECTRON_BIN_RE, argValue, isElectronHelper, electronMainApp, appDirOf, processLabel, childrenIndex, collectTree, findOrphanHelpers,
};
