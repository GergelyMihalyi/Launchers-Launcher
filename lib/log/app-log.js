// @ts-check
'use strict';

// The launcher's log file: `createLogger(file, maxBytes)` (async append + size-based rotation) and the ONE process-wide instance on
// `~/.local/share/launchers-launcher.log`, `appLog()` — bootstrap.js and main.js share it (two instances on the same file each kept
// their own byte count, so neither rotated on the other's lines).

const fs = require('fs');
const path = require('path');
const { dataHome } = require('../xdg.js');

/** The log's size limit; above it the file goes to `.1` (one backup). */
const APP_LOG_MAX_BYTES = 2 * 1024 * 1024;

// Async logging with size-based rotation (one .1 backup). Callers pass a plain message, this prepends the timestamp. The lines go out
// in order, one append at a time: what arrives while one is in flight waits in the queue and goes out with the next one (parallel
// `appendFile`s may land out of order, and each costs a pool thread). `log.flushSync()` writes the queue at once — the exit paths call it,
// since `app.exit()` does not wait for a pending append. `log.sync(msg)` writes one line at once even past an append in flight (it may land
// ahead of that chunk, but before `ready` an `app.exit()` drops the in-flight append — a fatal line logged with `log()` was lost there).
// The byte count lives in a closure, so several instances (tests) stay independent.
/** @param {string} logFile @param {number} maxBytes */
function createLogger(logFile, maxBytes) {
    let fileBytes = 0;
    try { fileBytes = fs.statSync(logFile).size; } catch (err) { /* no file yet */ }
    /** @type {string[]} */
    let queue = [];
    let writing = false;

    // The queued lines as one chunk — the file rotated first when the chunk would take it over the limit.
    function takeChunk() {
        const chunk = queue.join('');
        queue = [];
        const bytes = Buffer.byteLength(chunk);
        if (fileBytes > 0 && fileBytes + bytes > maxBytes) {
            try { fs.renameSync(logFile, logFile + '.1'); } catch (err) { /* best effort */ }
            fileBytes = 0;
        }
        fileBytes += bytes;
        return chunk;
    }

    function drain() {
        if (writing || !queue.length) return;
        writing = true;
        fs.appendFile(logFile, takeChunk(), () => {
            writing = false;
            drain();
        });
    }

    /** @param {string} msg */
    function log(msg) {
        queue.push(`[${new Date().toISOString()}] ${msg}\n`);
        drain();
    }
    // Explicit levels: `WARN`/`ERROR` after the timestamp — the Log subview filters on it
    // (lib/log/log-lines.js `classifyLogLine`; unmarked lines are classified by keyword).
    log.warn = (/** @type {string} */ msg) => log(`WARN ${msg}`);
    log.error = (/** @type {string} */ msg) => log(`ERROR ${msg}`);
    log.flushSync = () => {
        if (!queue.length) return;
        try { fs.appendFileSync(logFile, takeChunk()); } catch (err) { /* best effort */ }
    };
    log.sync = (/** @type {string} */ msg) => {
        queue.push(`[${new Date().toISOString()}] ${msg}\n`);
        log.flushSync();
    };
    return log;
}

/** The app log's path — the host scripts (bin/) look there too. */
function appLogFile() {
    return path.join(dataHome(), 'launchers-launcher.log');
}

/** @type {ReturnType<typeof createLogger> | null} */
let shared = null;

/** The process-wide app logger (created on the first call). */
function appLog() {
    if (!shared) shared = createLogger(appLogFile(), APP_LOG_MAX_BYTES);
    return shared;
}

module.exports = { createLogger, appLog, appLogFile, APP_LOG_MAX_BYTES };
