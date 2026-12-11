// @ts-check
'use strict';

// Copies the BIOS folder's recognized BIOS / firmware / key files into the added emulators' own folders (`bios-targets.js`) and reports
// what each emulator has. Copy only — never move, link or overwrite (user decision 2026-12-06: copying; a flatpak emulator would not see a
// link's target, and a file already there is the user's). The BIOS folder sits in the game folder (maybe a sleeping NAS): it is walked
// and hashed in the scan child (`scanFolder`), a file is copied by `cp -n` with a timeout. The emulators' own folders are no safer: a
// flatpak's file chooser stores a document-portal view (`/run/user/<uid>/doc/…`) of a NAS folder there (this machine: DuckStation, PCSX2)
// — so main touches no folder at all: existence by one `sh` probe, folders by `mkdir -p`, both with a timeout.
// Background: docs/dev/emu-setup.md#bios-and-keys

const path = require('path');
const { execFile } = require('child_process');
const { BIOS_TARGETS, targetNames } = require('./bios-targets.js');
const { runProbe } = require('../dir-list-probe.js');
const { makeDirs } = require('./rom-root-probe.js');
const { withTimeout } = require('../exec.js');
const { BIOS_IMPORT_TIMEOUT_MS, ROM_DIR_PROBE_TIMEOUT_MS } = require('../timings.js');

/** @typedef {Array<{ file: string, match: { kind: string, system: string, names: string[] } }>} BiosFiles */
/** @typedef {(dir: string) => Promise<BiosFiles>} BiosFolderScan a folder's recognized files, found in the scan child (bios-folder-scan.js) */

/**
 * The copies to make: every recognized file into every added target that takes it, under the target's name(s); a destination that
 * already exists is skipped (`exists`).
 * @param {Array<{ file: string, match: any }>} files @param {Array<{ target: import('./bios-targets.js').BiosTarget, dir: string }>} targets
 * @param {(dest: string) => boolean} exists
 * @returns {Array<{ src: string, dest: string, targetId: string, system: string }>}
 */
function planBiosCopies(files, targets, exists) {
    const plan = [];
    const taken = new Set();
    for (const { target, dir } of targets) {
        if (!dir) continue;
        for (const { file, match } of files) {
            for (const name of targetNames(target, match)) {
                const dest = path.join(dir, name);
                if (taken.has(dest) || path.resolve(dest) === path.resolve(file) || exists(dest)) continue;
                taken.add(dest);
                plan.push({ src: file, dest, targetId: target.id, system: match.system });
            }
        }
    }
    return plan;
}

/**
 * The added emulators' targets with their resolved folders.
 * @param {Iterable<string>} addedIds @param {Record<string, () => string>} roots
 * @returns {Array<{ target: import('./bios-targets.js').BiosTarget, dir: string }>}
 */
function resolveTargets(addedIds, roots) {
    const added = new Set(addedIds);
    return BIOS_TARGETS.filter((t) => added.has(t.id)).map((target) => {
        let dir = '';
        try { dir = target.dir(roots); } catch (err) { /* an unknown root → no folder */ }
        return { target, dir };
    });
}

// One line per argument: 1 = it is there, 0 = not.
const EXISTS_SCRIPT = 'for p in "$@"; do if [ -e "$p" ]; then echo 1; else echo 0; fi; done; exit 0';

/**
 * Which of the paths are there, OUT of the main process. @param {string[]} paths
 * @returns {Promise<Set<string>|null>} null = no answer in time / could not run (nothing is known)
 */
async function existingPaths(paths) {
    if (!paths.length) return new Set();
    const res = await runProbe(EXISTS_SCRIPT, paths, { name: 'bios-exists' });
    const lines = res.ok ? res.out.split('\n') : [];
    if (lines.length < paths.length) return null;
    return new Set(paths.filter((p, i) => lines[i].trim() === '1'));
}

/**
 * One copy, OUT of the main process (the source may be on a sleeping NAS): `cp -n` with a timeout; never over an existing file.
 * @param {string} src @param {string} dest @returns {Promise<void>}
 */
function copyOutOfProcess(src, dest) {
    return new Promise((resolve, reject) => {
        execFile('cp', ['-n', '--', src, dest], { timeout: ROM_DIR_PROBE_TIMEOUT_MS, killSignal: 'SIGKILL' }, (err, stdout, stderr) => {
            if (!err) { resolve(); return; }
            const e = /** @type {Error & { killed?: boolean }} */ (err);
            reject(new Error(e.killed ? 'the BIOS folder did not answer in time' : (String(stderr || '').trim() || e.message)));
        });
    });
}

/**
 * Copies the BIOS folder's recognized files into the added emulators' folders.
 * @param {{ biosDir: string, addedIds: Iterable<string>, roots: Record<string, () => string>, scanFolder: BiosFolderScan,
 *   log?: (msg: string) => void, copy?: (src: string, dest: string) => Promise<void>, exists?: typeof existingPaths,
 *   mkdirs?: (dirs: string[]) => Promise<{ ok: boolean, error?: string }> }} o `exists` / `mkdirs`: out of process (tests: stubs)
 * @returns {Promise<{ ok: boolean, found: number, copied: Array<{ dest: string, targetId: string, system: string }>, failed: number }>}
 */
async function importBios({
    biosDir, addedIds, roots, scanFolder, log = () => {}, copy = copyOutOfProcess, exists = existingPaths, mkdirs = makeDirs,
}) {
    const run = async () => {
        const files = biosDir ? await scanFolder(biosDir) : [];
        const candidates = planBiosCopies(files, resolveTargets(addedIds, roots), () => false);
        const there = await exists(candidates.map((c) => c.dest));
        if (!there) {
            log('[emu-setup] BIOS copy skipped: the emulators\' BIOS folders did not answer in time');
            return { ok: false, found: files.length, copied: [], failed: candidates.length };
        }
        const plan = candidates.filter((c) => !there.has(c.dest));
        const made = await mkdirs([...new Set(plan.map((c) => path.dirname(c.dest)))]);
        if (!made.ok) log(`[emu-setup] BIOS folders not made: ${made.error}`); // the copies into a missing one fail one by one below
        const copied = [];
        let failed = 0;
        for (const c of plan) {
            try {
                await copy(c.src, c.dest);
                copied.push({ dest: c.dest, targetId: c.targetId, system: c.system });
            } catch (err) {
                failed += 1;
                log(`[emu-setup] BIOS copy failed (${c.src} → ${c.dest}): ${err.message}`);
            }
        }
        if (copied.length) log(`[emu-setup] BIOS copied: ${copied.map((c) => `${c.targetId} ← ${path.basename(c.dest)}`).join(', ')}`);
        return { ok: failed === 0, found: files.length, copied, failed };
    };
    return withTimeout(run(), BIOS_IMPORT_TIMEOUT_MS, 'bios import');
}

/**
 * What each added emulator has in its own folder: per BIOS system the number of recognized files, per key file whether it is there.
 * @param {{ addedIds: Iterable<string>, roots: Record<string, () => string>, scanFolder: BiosFolderScan, exists?: typeof existingPaths }} o
 *   `scanFolder`: in the scan child's `rom` lane (an emulator's folder may be a NAS view); `exists`: out of process (tests: a stub)
 * @returns {Promise<Record<string, { dir: string, systems: Record<string, number>, keys: Record<string, boolean> }>>}
 */
async function biosStatus({ addedIds, roots, scanFolder, exists = existingPaths }) {
    const run = async () => {
        /** @type {Record<string, { dir: string, systems: Record<string, number>, keys: Record<string, boolean> }>} */
        const out = {};
        const targets = resolveTargets(addedIds, roots);
        const keyPaths = targets.flatMap(({ target, dir }) => (dir ? (target.keys || []).map((k) => path.join(dir, k)) : []));
        const there = (await exists(keyPaths)) || new Set();
        for (const { target, dir } of targets) {
            /** @type {Record<string, number>} */
            const systems = {};
            /** @type {Record<string, boolean>} */
            const keys = {};
            for (const k of target.keys || []) keys[k] = !!dir && there.has(path.join(dir, k));
            if (target.systems && dir) {
                for (const { match } of await scanFolder(dir)) {
                    if (match.kind === 'bios') systems[match.system] = (systems[match.system] || 0) + 1;
                }
            }
            out[target.id] = { dir, systems, keys };
        }
        return out;
    };
    return withTimeout(run(), BIOS_IMPORT_TIMEOUT_MS, 'bios status');
}

module.exports = { planBiosCopies, resolveTargets, importBios, biosStatus, copyOutOfProcess };
