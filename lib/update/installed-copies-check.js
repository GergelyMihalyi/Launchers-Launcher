// @ts-check
'use strict';

// Reads the files install.sh copied out of the repo and their repo sources (async, under one time limit) into the Diagnostics
// "Installed copies" result — the comparison itself is lib/update/installed-copies-drift.js. Never throws, never copies anything (the
// watcher's copy needs sudo: the row only tells the user the command).

const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { withTimeout } = require('../exec.js');
const { INSTALLED_COPIES_CHECK_TIMEOUT_MS } = require('../timings.js');
const {
    INSTALLED_COPIES, DEFAULT_REPO_DIR_NAME, compareInstalledCopy, installedCopiesState, installedCopyFixes,
} = require('./installed-copies-drift.js');

// A missing file → `null`; any other error (no permission, a folder in its place) throws.
async function readOrNull(file) {
    try {
        return await fsp.readFile(file, 'utf8');
    } catch (err) {
        if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
        throw err;
    }
}

/** @param {string} p */
const realpathOrNull = (p) => fsp.realpath(p).catch(() => null);

/**
 * @typedef {{ state: 'up-to-date'|'differs'|'not-installed'|'unknown',
 *   copies: Array<{ id: string, path: string, status: 'same'|'differs'|'missing'|'unknown' }>,
 *   fixes: Array<{ ids: string[], cmd: string }> }} InstalledCopiesReport
 */

/**
 * @param {{ repoDir: string, home?: string, dests?: Record<string, string> }} o `repoDir` = the folder the app runs from; `dests`
 *   (copy id → path) replaces the table's destinations (tests)
 * @returns {Promise<InstalledCopiesReport>}
 */
async function checkInstalledCopies({ repoDir, home = os.homedir(), dests = {} }) {
    const run = async () => {
        const defaultDir = path.join(home, DEFAULT_REPO_DIR_NAME);
        const [realRepo, realDefault] = await Promise.all([realpathOrNull(repoDir), realpathOrNull(defaultDir)]);
        const defaultIsRepo = !!realRepo && realDefault === realRepo;
        /** @type {string[]} */
        const repoPaths = [...new Set([repoDir, realRepo, defaultIsRepo ? defaultDir : null].filter((p) => typeof p === 'string'))];
        const copies = await Promise.all(INSTALLED_COPIES.map(async (copy) => {
            const dest = dests[copy.id] || copy.dest(home);
            /** @type {'same'|'differs'|'missing'|'unknown'} */
            let status;
            try {
                const [template, installed] = await Promise.all([readOrNull(path.join(repoDir, copy.source)), readOrNull(dest)]);
                status = compareInstalledCopy(copy, { template, installed, repoPaths, defaultIsRepo });
            } catch {
                status = 'unknown';
            }
            return { id: copy.id, path: dest, status };
        }));
        return { state: installedCopiesState(copies), copies, fixes: installedCopyFixes(copies, { repoDir, home }) };
    };
    try {
        return await withTimeout(run(), INSTALLED_COPIES_CHECK_TIMEOUT_MS, 'installed copies');
    } catch {
        return { state: 'unknown', copies: [], fixes: [] };
    }
}

module.exports = { checkInstalledCopies };
