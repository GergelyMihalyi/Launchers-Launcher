// @ts-check
'use strict';

// The scan child process of one scan pool (lib/scan/scan-pool.js): forks `scan-worker.js` and hands the pool a small handle —
// `postMessage`, `terminate` (SIGKILL: a child stuck in a read on the `hard` NFS mount dies on it; a worker thread stuck there could never
// be stopped, and it hung every exit of the app), `on('message' | 'error' | 'exit')`. The IPC channel holds the event loop only while a
// request is out. Background: docs/dev/infrastructure.md#scan-child-processes

const path = require('path');
const { fork } = require('child_process');
const { EventEmitter } = require('events');

const CHILD_ENTRY = path.join(__dirname, 'scan-worker.js');

/**
 * @typedef {Object} ScanChild
 * @property {number | undefined} pid
 * @property {(msg: any) => void} postMessage
 * @property {() => void} terminate
 * @property {(event: 'message' | 'error' | 'exit', fn: (arg: any) => void) => ScanChild} on   `exit` gets the code, or the signal's name
 */

/**
 * @param {Object} [opts]
 * @param {string | null} [opts.persistDir]   the metadata cache folder (lib/scan/scan-meta-cache.js) — none: memory only
 * @param {string} [opts.entry]               the child's script (tests)
 * @param {typeof fork} [opts.forkFn]         injectable for tests
 * @returns {ScanChild}
 */
function startScanChild({ persistDir = null, entry = CHILD_ENTRY, forkFn = fork } = {}) {
    // `execArgv: []`: the parent's own flags (a test runner's `--require`) are not the child's. Under Electron `fork` runs the child on
    // Electron's bundled Node (ELECTRON_RUN_AS_NODE, set by Electron). `advanced`: the worker era's structured clone (Buffer, Map) over IPC.
    const child = forkFn(entry, persistDir ? [persistDir] : [], {
        execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    const events = new EventEmitter();
    let outstanding = 0;
    /** @param {boolean} hold */
    function holdLoop(hold) {
        const channel = /** @type {any} */ (child).channel;
        if (channel) {
            if (hold) channel.ref();
            else channel.unref();
        }
    }
    child.unref();
    holdLoop(false);
    child.on('message', (msg) => {
        outstanding = Math.max(0, outstanding - 1);
        if (!outstanding) holdLoop(false);
        events.emit('message', msg);
    });
    child.on('error', (err) => events.emit('error', err));
    child.on('exit', (code, signal) => events.emit('exit', code == null ? signal : code));

    /** @type {ScanChild} */
    const handle = {
        pid: child.pid,
        postMessage(msg) {
            outstanding++;
            holdLoop(true);
            child.send(msg); // a closed channel is an async 'error' event, not a throw
        },
        terminate() {
            child.kill('SIGKILL');
        },
        on(event, fn) {
            events.on(event, fn);
            return handle;
        },
    };
    return handle;
}

module.exports = { startScanChild };
