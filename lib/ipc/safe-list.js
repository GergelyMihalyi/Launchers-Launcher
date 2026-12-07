// @ts-check
'use strict';

// The uniform answer of a query handler: `{ ok, items }` — "nothing there" (`ok: true, items: []`) and "the query failed" (`ok: false`,
// logged) stay distinguishable (e.g. a timed-out pactl); the renderer shows its error view on `!res.ok`. Never throws.
// Background: docs/dev/architecture.md#ipc-conventions

/**
 * @param {(msg: string) => void} log
 * @returns {<T>(label: string, fn: () => T[] | Promise<T[]>) => Promise<{ ok: boolean, items: T[] }>}
 */
function createSafeList(log) {
    return async function safeList(label, fn) {
        try {
            return { ok: true, items: await fn() };
        } catch (err) {
            log(`${label}: ${err.message}`);
            return { ok: false, items: [] };
        }
    };
}

module.exports = { createSafeList };
