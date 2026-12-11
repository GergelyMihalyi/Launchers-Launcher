// @ts-check
'use strict';

// A folder that may be the game folder (a `hard` NFS mount whose server sleeps) looked at OUT of the main process: one short-lived `sh`
// per question, with a timeout that SIGKILLs its whole process group. `fs` in main would freeze it (sync) or hold one of libuv's four
// pool threads for good (async — and the DNS of every download with it). `runProbe` is the shared runner (lib/emu-setup/rom-root-probe.js
// builds on it too); `listDirOutOfProcess` lists one folder's direct subfolders or files (the folder picker: `listSubdirsOutOfProcess`, the
// screenshots saved next to a ROM). Background: docs/dev/infrastructure.md#paths-files-and-downloads

const path = require('path');
const { spawn } = require('child_process');
const { isJunkEntry } = require('./dir-browse.js');
const { ROM_DIR_PROBE_TIMEOUT_MS } = require('./timings.js');

/**
 * Runs `sh -c script name ...args` in its own process group. Never rejects; `ok: false` = no answer in time / non-zero exit / could not run.
 * @param {string} script @param {string[]} args
 * @param {{ timeoutMs?: number, spawnFn?: typeof spawn, name?: string }} [opts] `spawnFn` for the tests
 * @returns {Promise<{ ok: boolean, out: string, code: number | null }>}
 */
function runProbe(script, args, { timeoutMs = ROM_DIR_PROBE_TIMEOUT_MS, spawnFn = spawn, name = 'dir-probe' } = {}) {
    return new Promise((resolve) => {
        let done = false;
        /** @type {ReturnType<typeof setTimeout> | undefined} */
        let timer;
        let out = '';
        /** @param {boolean} ok @param {number | null} code */
        const finish = (ok, code) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve({ ok, out: ok ? out : '', code });
        };
        /** @type {import('child_process').ChildProcess} */
        let child;
        try {
            // own process group: a command stuck on the mount is a grandchild — killing only `sh` would leave it holding the pipe
            child = spawnFn('sh', ['-c', script, name, ...args], {
                detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, LC_ALL: 'C' },
            });
        } catch (err) {
            finish(false, null);
            return;
        }
        timer = setTimeout(() => {
            try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch (err) { /* already gone */ }
            finish(false, null);
        }, timeoutMs);
        if (child.stdout) {
            child.stdout.setEncoding('utf8');
            child.stdout.on('data', (s) => { out += s; });
        }
        child.on('error', () => finish(false, null));
        child.on('close', (code) => finish(code === 0, code));
    });
}

// $1 = the folder, $2 = `d` (subfolders) | `f` (files). A symlink counts as what it points to (`-L`); one NUL-ended `<mtime> <name>` per
// entry (a name may hold a newline). Not a readable folder → exit 2; one unreadable entry (a symlink loop) does not fail the listing.
const LIST_SCRIPT = '[ -d "$1" ] && [ -r "$1" ] && [ -x "$1" ] || exit 2; '
    + 'find -L "$1" -mindepth 1 -maxdepth 1 -type "$2" -printf \'%T@ %f\\0\' 2>/dev/null; exit 0';

/** @param {string} out @returns {Array<{ name: string, mtimeMs: number }>} */
function parseListing(out) {
    const entries = [];
    for (const rec of out.split('\0')) {
        const sp = rec.indexOf(' ');
        if (sp <= 0) continue;
        const name = rec.slice(sp + 1);
        const mtime = Number(rec.slice(0, sp));
        if (name) entries.push({ name, mtimeMs: Number.isFinite(mtime) ? Math.round(mtime * 1000) : 0 });
    }
    return entries;
}

/**
 * The direct subfolders (`kind: 'dir'`) or files (`'file'`) of a folder, hidden ones included (the caller filters). Never rejects.
 * @param {string} dir @param {'dir' | 'file'} kind
 * @param {{ timeoutMs?: number, spawnFn?: typeof spawn }} [opts]
 * @returns {Promise<{ ok: boolean, entries: Array<{ name: string, mtimeMs: number }> }>} `ok: false` = not a folder / no answer in time
 */
async function listDirOutOfProcess(dir, kind, opts = {}) {
    const res = await runProbe(LIST_SCRIPT, [dir, kind === 'dir' ? 'd' : 'f'], { ...opts, name: 'dir-list' });
    return res.ok ? { ok: true, entries: parseListing(res.out) } : { ok: false, entries: [] };
}

const NAME_ORDER = new Intl.Collator('hu', { sensitivity: 'base' });

/**
 * The folder picker's view of a folder: its non-hidden subfolders (a symlinked one too), sorted, and its parent. Never rejects.
 * @param {string} dirPath @param {{ timeoutMs?: number, spawnFn?: typeof spawn }} [opts]
 * @returns {Promise<{ ok: boolean, path: string, parent: string | null, dirs: Array<{ name: string, path: string }> }>} `ok: false` = not a
 *   readable folder / no answer in time
 */
async function listSubdirsOutOfProcess(dirPath, opts = {}) {
    const resolved = path.resolve(dirPath);
    const res = await listDirOutOfProcess(resolved, 'dir', opts);
    if (!res.ok) return { ok: false, path: resolved, parent: null, dirs: [] };
    const up = path.dirname(resolved);
    const dirs = res.entries.map((e) => e.name)
        .filter((name) => !name.startsWith('.') && !isJunkEntry(name))
        .sort(NAME_ORDER.compare)
        .map((name) => ({ name, path: path.join(resolved, name) }));
    return { ok: true, path: resolved, parent: up === resolved ? null : up, dirs };
}

module.exports = { runProbe, listDirOutOfProcess, listSubdirsOutOfProcess, parseListing };
