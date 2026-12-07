// @ts-check
'use strict';

// Imports the game folder's RetroArch systems with RetroArch's OWN scanner (`--scan=<folder>`): RetroArch matches every file against its
// database and writes / extends its playlists (`playlists/<System>.lpl`), which the Games panel's RetroArch source reads — so no playlist
// is written here. Measured on the machine (RetroArch 1.22): headless, exits by itself, a known ROM is added under its database label.
// Background: docs/dev/emu-setup.md#retroarch

const fs = require('fs');
const path = require('path');
const { execFileAsync } = require('../exec.js');
const { RETROARCH_SCAN_TIMEOUT_MS } = require('../timings.js');
const { variantExecSpec } = require('../launch/launch-specs.js');
const { RETROARCH_FLATPAK_ID } = require('../launchers/retroarch-library.js');
const { retroarchSystems } = require('./emu-systems.js');

/** Does the folder hold at least one (non-hidden) entry. @param {string} dir */
function hasEntries(dir) {
    try {
        return fs.readdirSync(dir).some((name) => !name.startsWith('.'));
    } catch (err) {
        return false;
    }
}

/**
 * The folders to scan: the game folder's RetroArch systems (no standalone emulator of theirs is added) that hold something.
 * @param {string} root the game folder @param {Iterable<string>} addedIds the added launchers' ids
 * @returns {Array<{ folder: string, dir: string, system: string }>}
 */
function retroarchScanTargets(root, addedIds) {
    if (!root) return [];
    return retroarchSystems(addedIds)
        .map((s) => ({ folder: s.folder, dir: path.join(root, s.folder), system: String(s.libretro) }))
        .filter((t) => hasEntries(t.dir));
}

/**
 * @param {Object} deps
 * @param {(msg: string) => void} deps.log
 * @param {(file: string, args: string[], opts?: any) => Promise<any>} [deps.exec] for tests
 */
function createRetroarchScanner(deps) {
    const { log, exec = execFileAsync } = deps;
    let running = null;

    /**
     * Scans the folders one after another with the added RetroArch's variant (flatpak / native). One run at a time: a second call while
     * one runs gets the running one's promise.
     * @param {{ cmd?: string, args?: string[] } | null} launcher the added RetroArch
     * @param {Array<{ dir: string, system: string }>} targets
     * @returns {Promise<{ ok: boolean, scanned: number, failed: number }>}
     */
    function scan(launcher, targets) {
        if (running) return running;
        running = (async () => {
            let scanned = 0;
            let failed = 0;
            for (const t of targets) {
                const spec = variantExecSpec(/** @type {any} */ (launcher), ['run', RETROARCH_FLATPAK_ID, `--scan=${t.dir}`]);
                try {
                    await exec(spec.cmd, spec.args, { timeout: RETROARCH_SCAN_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 });
                    scanned += 1;
                    log(`[emu-setup] RetroArch scan done: ${t.system} (${t.dir})`);
                } catch (err) {
                    failed += 1;
                    log(`[emu-setup] RetroArch scan failed (${t.dir}): ${err.killed ? 'timeout' : err.message}`);
                }
            }
            return { ok: failed === 0, scanned, failed };
        })().finally(() => { running = null; });
        return running;
    }

    return { scan, isRunning: () => !!running };
}

module.exports = { retroarchScanTargets, createRetroarchScanner };
