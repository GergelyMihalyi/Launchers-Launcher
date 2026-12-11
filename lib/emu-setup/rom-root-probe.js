// @ts-check
'use strict';

// The game folder looked at and made OUT of the main process: one short-lived `sh` (lib/dir-list-probe.js `runProbe`) prints a folder's
// real path and, per asked folder, whether it is there and how many (non-hidden) entries it has; a missing layout is made with one
// `mkdir -p`. Both with a timeout that SIGKILLs the whole process group. `fs` in main would freeze it on a `hard` NFS mount whose server sleeps (sync), or hold libuv's
// four pool threads for good (async — one `readdir` per system folder took them all, and the DNS of every download with them).
// Background: docs/dev/emu-setup.md#the-game-folder

const path = require('path');
const { execFile } = require('child_process');
const { runProbe } = require('../dir-list-probe.js');
const { ROM_DIR_PROBE_TIMEOUT_MS } = require('../timings.js');
const { EMU_SYSTEMS } = require('./emu-systems.js');
const { biosSiblingOf, biosDirFor } = require('./rom-root.js');

// $1 = the folder whose real path comes first (an empty line when it is not there), then one line per folder: its entry count or `-`.
const PROBE_SCRIPT = 'r=$1; shift; realpath -e -- "$r" 2>/dev/null || echo; '
    + 'for d in "$@"; do if [ -d "$d" ]; then ls -f -- "$d" 2>/dev/null | grep -vc "^\\."; else echo -; fi; done; exit 0';

/** @typedef {{ ok: boolean, real: string, entries: Map<string, number> }} DirProbe `entries`: only the folders that are there */

/** @param {string} out @param {string[]} dirs @returns {DirProbe} */
function parseProbe(out, dirs) {
    const lines = out.split('\n');
    if (lines.length < dirs.length + 1) return { ok: false, real: '', entries: new Map() };
    const entries = new Map();
    dirs.forEach((d, i) => {
        const line = lines[i + 1].trim();
        if (/^\d+$/.test(line)) entries.set(d, Number(line));
    });
    return { ok: true, real: lines[0].trim(), entries };
}

/**
 * @param {string} root the folder whose real path is asked ('' → none)
 * @param {string[]} dirs absolute folders to look at
 * @param {{ timeoutMs?: number, spawnFn?: typeof import('child_process').spawn }} [opts] `spawnFn` for the tests
 * @returns {Promise<DirProbe>} never rejects; `ok: false` = no answer in time / could not run (nothing is known — not "empty")
 */
async function probeDirs(root, dirs, { timeoutMs = ROM_DIR_PROBE_TIMEOUT_MS, spawnFn } = {}) {
    if (!root && !dirs.length) return { ok: true, real: '', entries: new Map() };
    const res = await runProbe(PROBE_SCRIPT, [root, ...dirs], { timeoutMs, name: 'rom-root-probe', ...(spawnFn ? { spawnFn } : {}) });
    return res.ok ? parseProbe(res.out, dirs) : { ok: false, real: '', entries: new Map() };
}

/**
 * Makes the folders (with their parents). @param {string[]} dirs
 * @param {{ timeoutMs?: number, run?: typeof execFile }} [opts] `run` for the tests
 * @returns {Promise<{ ok: boolean, error?: string }>} never rejects
 */
function makeDirs(dirs, { timeoutMs = ROM_DIR_PROBE_TIMEOUT_MS, run = execFile } = {}) {
    if (!dirs.length) return Promise.resolve({ ok: true });
    return new Promise((resolve) => {
        try {
            run('mkdir', ['-p', '--', ...dirs], { timeout: timeoutMs, killSignal: 'SIGKILL', env: { ...process.env, LC_ALL: 'C' } }, (err, stdout, stderr) => {
                if (!err) { resolve({ ok: true }); return; }
                const e = /** @type {Error & { killed?: boolean }} */ (err);
                resolve({ ok: false, error: e.killed ? 'the folder did not answer in time' : (String(stderr || '').trim() || e.message) });
            });
        } catch (err) {
            resolve({ ok: false, error: /** @type {Error} */ (err).message });
        }
    });
}

/**
 * The game folder as it is now: its real path, the entries per system folder, its BIOS folder (the EmuDeck sibling when it is there)
 * and which of the asked extra folders are there — in one probe.
 * @param {string} root the game folder ('' → none) @param {string} chosenBios the `biosDir` key
 * @param {{ extraDirs?: string[], probe?: typeof probeDirs }} [opts]
 * @returns {Promise<{ ok: boolean, real: string, counts: Record<string, number>, dirs: Set<string>, biosDir: string }>} `dirs`: every
 *   looked-at folder that is there; `real`: the folder itself when it is not there / did not answer
 */
async function inspectRomRoot(root, chosenBios, { extraDirs = [], probe = probeDirs } = {}) {
    const systemDirs = root ? EMU_SYSTEMS.map((s) => path.join(root, s.folder)) : [];
    const sibling = chosenBios ? '' : biosSiblingOf(root);
    const bios = [sibling, biosDirFor(root, chosenBios, false)].filter(Boolean);
    const res = await probe(root, [...new Set([...(root ? [root] : []), ...systemDirs, ...bios, ...extraDirs])]);
    /** @type {Record<string, number>} */
    const counts = {};
    EMU_SYSTEMS.forEach((s, i) => {
        const n = root ? res.entries.get(systemDirs[i]) : undefined;
        if (n !== undefined) counts[s.folder] = n;
    });
    return {
        ok: res.ok, real: res.real || root, counts, dirs: new Set(res.entries.keys()),
        biosDir: biosDirFor(root, chosenBios, !!sibling && res.entries.has(sibling)),
    };
}

/**
 * The BIOS folder alone (no system folders looked at): a process only for a `…/roms` game folder without a chosen BIOS folder.
 * @param {string} root @param {string} chosenBios @param {{ probe?: typeof probeDirs }} [opts]
 */
async function resolveBiosDir(root, chosenBios, { probe = probeDirs } = {}) {
    const sibling = chosenBios ? '' : biosSiblingOf(root);
    if (!sibling) return biosDirFor(root, chosenBios, false);
    return biosDirFor(root, chosenBios, (await probe('', [sibling])).entries.has(sibling));
}

/** Is the path a folder (asked out of process). @param {string} dir */
async function isDirOutOfProcess(dir) {
    return (await probeDirs('', [dir])).entries.has(dir);
}

module.exports = { probeDirs, makeDirs, inspectRomRoot, resolveBiosDir, isDirOutOfProcess };
