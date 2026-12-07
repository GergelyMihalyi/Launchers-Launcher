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

// Async logging with size-based rotation (one .1 backup). Callers pass a plain message, this prepends the timestamp. The `logBytes`
// state lives in a closure, so several instances (tests) stay independent.
/** @param {string} logFile @param {number} maxBytes */
function createLogger(logFile, maxBytes) {
    let logBytes = 0;
    try { logBytes = fs.statSync(logFile).size; } catch (err) { /* no file yet */ }

    /** @param {string} msg */
    function log(msg) {
        const line = `[${new Date().toISOString()}] ${msg}\n`;
        logBytes += Buffer.byteLength(line);
        if (logBytes > maxBytes) {
            try { fs.renameSync(logFile, logFile + '.1'); } catch (err) { /* best effort */ }
            logBytes = Buffer.byteLength(line);
        }
        fs.appendFile(logFile, line, () => { });
    }
    // Explicit levels: `WARN`/`ERROR` after the timestamp — the Log subview filters on it
    // (lib/log/log-lines.js `classifyLogLine`; unmarked lines are classified by keyword).
    log.warn = (/** @type {string} */ msg) => log(`WARN ${msg}`);
    log.error = (/** @type {string} */ msg) => log(`ERROR ${msg}`);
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
