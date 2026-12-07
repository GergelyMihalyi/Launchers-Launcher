// @ts-check
'use strict';

// Does a game file exist before its launch — asked in a short-lived `test -e` process with a timeout, NOT with `fs` in the main process:
// on a `hard` NFS mount whose server sleeps / is gone a `stat` waits until the server is back (`fs.existsSync` froze the whole main
// process; an async `fs` call would hold one of libuv's few pool threads for good). The process is SIGKILLed at the timeout (an NFS wait
// is killable). Background: docs/dev/launching.md#failed-launches

const { execFile } = require('child_process');
const { ROM_CHECK_TIMEOUT_MS } = require('../timings.js');

/** @typedef {'ok' | 'missing' | 'unreachable' | 'unknown'} RomFileStatus `unknown` = the check itself could not run (the launch goes on) */

/**
 * @param {string} filePath
 * @param {{ timeoutMs?: number, run?: typeof execFile }} [opts] `run` for the tests
 * @returns {Promise<RomFileStatus>}
 */
function romFileStatus(filePath, { timeoutMs = ROM_CHECK_TIMEOUT_MS, run = execFile } = {}) {
    return new Promise((resolve) => {
        try {
            run('test', ['-e', filePath], { timeout: timeoutMs, killSignal: 'SIGKILL' }, (err) => {
                if (!err) { resolve('ok'); return; }
                const e = /** @type {NodeJS.ErrnoException & { killed?: boolean, signal?: string | null }} */ (err);
                if (e.killed || e.signal) resolve('unreachable');
                else if (/** @type {unknown} */ (e.code) === 1) resolve('missing');
                else resolve('unknown');
            });
        } catch (err) {
            resolve('unknown');
        }
    });
}

module.exports = { romFileStatus };
