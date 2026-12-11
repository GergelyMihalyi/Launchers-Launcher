// @ts-check
'use strict';

// Guarded wrapper of Electron's `ipcMain` (`main.js` wraps it ONCE). An exception thrown in an `on` listener would be an
// `uncaughtException` (ALWAYS fatal in `bootstrap.js`), so: `on` → the throw is logged and swallowed; `handle` → logged, the error
// propagates (the `invoke` Promise rejects). The `handle` response is capped at `IPC_HANDLE_TIMEOUT_MS` (overridable per channel).
// The SYNCHRONOUS part of every listener / handler is timed: while it runs the whole main process stands (no other IPC, timer or window
// event) — longer than `IPC_SYNC_BLOCK_WARN_MS` is a warning naming the channel (`blockStats()` keeps count + max per channel).
// Channel literals stay in place (ipc-channels contract test). Background: docs/dev/infrastructure.md#timeouts

const { withTimeout } = require('../exec.js');
const { IPC_HANDLE_TIMEOUT_MS, IPC_HANDLE_TIMEOUT_OVERRIDES, IPC_SYNC_BLOCK_WARN_MS } = require('../timings.js');

// A channel's block is logged the first `BLOCK_LOG_FIRST` times and after that only when it sets a new maximum — a slow but regular
// handler must not flood the log; the count and the maximum are kept either way.
const BLOCK_LOG_FIRST = 3;

/**
 * @param {import('../types.js').IpcMainLike} ipcMain
 * @param {(msg: string) => void} log errors
 * @param {{ defaultTimeoutMs?: number, timeouts?: Record<string, number>, warn?: (msg: string) => void, blockWarnMs?: number,
 *   now?: () => number }} [opts] `warn`: the block warnings (default: `log`); the rest is overridable for tests
 * @returns {import('../types.js').IpcMainLike & { blockStats: () => Record<string, { count: number, maxMs: number }> }}
 */
function guardIpcMain(ipcMain, log, {
    defaultTimeoutMs = IPC_HANDLE_TIMEOUT_MS, timeouts = IPC_HANDLE_TIMEOUT_OVERRIDES, warn = log, blockWarnMs = IPC_SYNC_BLOCK_WARN_MS,
    now = () => performance.now(),
} = {}) {
    const describe = (err) => (err && /** @type {any} */ (err).stack) || String(err);
    /** @type {Map<string, { count: number, maxMs: number }>} */
    const blocks = new Map();

    /** @param {string} channel @param {number} ms */
    function noteBlock(channel, ms) {
        if (ms < blockWarnMs) return;
        const b = blocks.get(channel) || { count: 0, maxMs: 0 };
        b.count++;
        const newMax = ms > b.maxMs;
        if (newMax) b.maxMs = ms;
        blocks.set(channel, b);
        if (b.count <= BLOCK_LOG_FIRST || newMax) {
            warn(`[ipc] ${channel} blocked the main process for ${Math.round(ms)} ms (synchronous work in the handler; #${b.count})`);
        }
    }

    /** @template T @param {string} channel @param {() => T} fn @returns {T} */
    function timed(channel, fn) {
        const start = now();
        try {
            return fn();
        } finally {
            noteBlock(channel, now() - start);
        }
    }

    return {
        on(channel, fn) {
            return ipcMain.on(channel, (event, ...args) => {
                try {
                    const r = /** @type {any} */ (timed(channel, () => fn(event, ...args)));
                    // a rejection of an async listener must not become an unhandled rejection either
                    if (r && typeof r.then === 'function') r.then(undefined, (err) => log(`[ipc] ${channel} error: ${describe(err)}`));
                } catch (err) {
                    log(`[ipc] ${channel} error (swallowed): ${describe(err)}`);
                }
            });
        },
        handle(channel, fn) {
            const ms = Object.prototype.hasOwnProperty.call(timeouts, channel) ? timeouts[channel] : defaultTimeoutMs;
            return ipcMain.handle(channel, async (event, ...args) => {
                try {
                    return await withTimeout(Promise.resolve().then(() => timed(channel, () => fn(event, ...args))), ms, `ipc ${channel}`);
                } catch (err) {
                    log(`[ipc] ${channel} error: ${describe(err)}`);
                    throw err;
                }
            });
        },
        blockStats: () => Object.fromEntries([...blocks].map(([k, v]) => [k, { ...v }])),
    };
}

module.exports = { guardIpcMain };
