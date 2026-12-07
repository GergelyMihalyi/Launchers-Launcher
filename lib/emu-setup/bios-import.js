// @ts-check
'use strict';

// Copies the BIOS folder's recognized BIOS / firmware / key files into the added emulators' own folders (`bios-targets.js`) and reports
// what each emulator has. Copy only — never move, link or overwrite (user decision 2026-12-06: copying; a flatpak emulator would not see a
// link's target, and a file already there is the user's). Async I/O under one time limit (a BIOS folder on a hung NFS).
// Background: docs/dev/emu-setup.md#bios-and-keys

const fs = require('fs');
const path = require('path');
const { identifyBiosFile, worthHashing, KEY_FILES } = require('./bios-catalog.js');
const { BIOS_TARGETS, targetNames } = require('./bios-targets.js');
const { withTimeout } = require('../exec.js');
const { BIOS_IMPORT_TIMEOUT_MS } = require('../timings.js');

/** How deep a BIOS folder is walked (EmuDeck keeps e.g. `bios/dc/`, `bios/pcsx2/bios/`). */
const MAX_DEPTH = 2;
/** The most files looked at in one folder walk. */
const MAX_FILES = 2000;

/**
 * The recognized files of a folder (async walk, hidden entries skipped; only files of a catalog size are read).
 * @param {string} dir
 * @returns {Promise<Array<{ file: string, match: { kind: string, system: string, names: string[] } }>>}
 */
async function scanBiosFolder(dir) {
    const out = [];
    let seen = 0;
    const visit = async (d, depth) => {
        let entries;
        try {
            entries = await fs.promises.readdir(d, { withFileTypes: true });
        } catch (err) {
            return;
        }
        for (const e of entries) {
            if (e.name.startsWith('.') || seen >= MAX_FILES) continue;
            const full = path.join(d, e.name);
            let st;
            try {
                st = await fs.promises.stat(full); // follows a symlink
            } catch (err) {
                continue;
            }
            if (st.isDirectory()) {
                if (depth < MAX_DEPTH) await visit(full, depth + 1);
                continue;
            }
            seen += 1;
            const isKey = !!KEY_FILES[e.name.toLowerCase()];
            if (!st.isFile() || (!isKey && !worthHashing(st.size))) continue;
            const content = isKey ? null : await fs.promises.readFile(full).catch(() => null);
            const match = identifyBiosFile(e.name, content);
            if (match) out.push({ file: full, match });
        }
    };
    await visit(dir, 0);
    return out;
}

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

/** @param {string} p */
function existsSync(p) {
    try {
        fs.accessSync(p);
        return true;
    } catch (err) {
        return false;
    }
}

/**
 * Copies the BIOS folder's recognized files into the added emulators' folders.
 * @param {{ biosDir: string, addedIds: Iterable<string>, roots: Record<string, () => string>, log?: (msg: string) => void }} o
 * @returns {Promise<{ ok: boolean, found: number, copied: Array<{ dest: string, targetId: string, system: string }>, failed: number }>}
 */
async function importBios({ biosDir, addedIds, roots, log = () => {} }) {
    const run = async () => {
        const files = biosDir ? await scanBiosFolder(biosDir) : [];
        const plan = planBiosCopies(files, resolveTargets(addedIds, roots), existsSync);
        const copied = [];
        let failed = 0;
        for (const c of plan) {
            try {
                await fs.promises.mkdir(path.dirname(c.dest), { recursive: true });
                await fs.promises.copyFile(c.src, c.dest, fs.constants.COPYFILE_EXCL);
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
 * @param {{ addedIds: Iterable<string>, roots: Record<string, () => string> }} o
 * @returns {Promise<Record<string, { dir: string, systems: Record<string, number>, keys: Record<string, boolean> }>>}
 */
async function biosStatus({ addedIds, roots }) {
    const run = async () => {
        /** @type {Record<string, { dir: string, systems: Record<string, number>, keys: Record<string, boolean> }>} */
        const out = {};
        for (const { target, dir } of resolveTargets(addedIds, roots)) {
            /** @type {Record<string, number>} */
            const systems = {};
            /** @type {Record<string, boolean>} */
            const keys = {};
            for (const k of target.keys || []) keys[k] = !!dir && existsSync(path.join(dir, k));
            if (target.systems && dir) {
                for (const { match } of await scanBiosFolder(dir)) {
                    if (match.kind === 'bios') systems[match.system] = (systems[match.system] || 0) + 1;
                }
            }
            out[target.id] = { dir, systems, keys };
        }
        return out;
    };
    return withTimeout(run(), BIOS_IMPORT_TIMEOUT_MS, 'bios status');
}

module.exports = { scanBiosFolder, planBiosCopies, resolveTargets, importBios, biosStatus };
