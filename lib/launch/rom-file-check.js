// @ts-check
'use strict';

// What is at a game's path — asked in a short-lived process with a timeout (`test` before a launch, `stat` for the details view), NOT
// with `fs` in the main process: on a `hard` NFS mount whose server sleeps / is gone a `stat` waits until the server is back
// (`fs.existsSync` froze the whole main process; an async `fs` call would hold one of libuv's few pool threads for good). The process
// is SIGKILLed at the timeout (an NFS wait is killable). Background: docs/dev/launching.md#failed-launches

const { execFile } = require('child_process');
const { ROM_CHECK_TIMEOUT_MS, ROM_INFO_TIMEOUT_MS } = require('../timings.js');

/** @typedef {'ok' | 'missing' | 'unreachable' | 'unknown'} RomFileStatus `unknown` = the check itself could not run (the launch goes on) */

/**
 * The failed check's meaning: killed at the timeout → `unreachable`; exit 1 (`test`: false, `stat`: no such entry) → `missing`.
 * @param {Error} err @returns {RomFileStatus}
 */
function failedStatus(err) {
    const e = /** @type {NodeJS.ErrnoException & { killed?: boolean, signal?: string | null }} */ (err);
    if (e.killed || e.signal) return 'unreachable';
    return /** @type {unknown} */ (e.code) === 1 ? 'missing' : 'unknown';
}

/**
 * @param {string} filePath
 * @param {{ timeoutMs?: number, run?: typeof execFile, regularFile?: boolean }} [opts] `regularFile`: only a regular file (or a
 *   symlink to one) counts as there (`test -f`; a folder of that name = `missing`) — default any entry (`test -e`: some emulators
 *   launch a game folder); `run` for the tests
 * @returns {Promise<RomFileStatus>}
 */
function romFileStatus(filePath, { timeoutMs = ROM_CHECK_TIMEOUT_MS, run = execFile, regularFile = false } = {}) {
    return new Promise((resolve) => {
        try {
            run('test', [regularFile ? '-f' : '-e', filePath], { timeout: timeoutMs, killSignal: 'SIGKILL' }, (err) => {
                resolve(err ? failedStatus(err) : 'ok');
            });
        } catch (err) {
            resolve('unknown');
        }
    });
}

/**
 * A game's path for the details view: there or not, a folder or a file with its size (`stat -L`, a symlink followed). Never rejects.
 * @param {string} filePath
 * @param {{ timeoutMs?: number, run?: typeof execFile }} [opts] `run` for the tests
 * @returns {Promise<{ status: RomFileStatus, isDir: boolean, sizeBytes: number | null }>}
 */
function romFileInfo(filePath, { timeoutMs = ROM_INFO_TIMEOUT_MS, run = execFile } = {}) {
    return new Promise((resolve) => {
        /** @param {RomFileStatus} status */
        const none = (status) => resolve({ status, isDir: false, sizeBytes: null });
        try {
            const opts = { timeout: timeoutMs, killSignal: /** @type {const} */ ('SIGKILL'), env: { ...process.env, LC_ALL: 'C' } };
            run('stat', ['-L', '-c', '%F|%s', '--', filePath], opts, (err, stdout) => {
                if (err) { none(failedStatus(err)); return; }
                const m = /^([^|\n]+)\|(\d+)$/m.exec(String(stdout));
                if (!m) { none('unknown'); return; }
                const isDir = m[1] === 'directory';
                resolve({ status: 'ok', isDir, sizeBytes: isDir ? null : Number(m[2]) });
            });
        } catch (err) {
            none('unknown');
        }
    });
}

module.exports = { romFileStatus, romFileInfo };
