// @ts-check
'use strict';

// Keyed in-flight dedupe: while a job of a key runs, another call with the same key gets that job's promise instead of a second run (one
// download / index build / probe per key at a time). The key is free again once the job settled. Background: docs/dev/infrastructure.md

function createSingleFlight() {
    /** @type {Map<string, Promise<any>>} */
    const inflight = new Map();
    return {
        /**
         * The running job of `key`, or `job()` started now. `job` is an async function (it must not throw synchronously).
         * @template T @param {string} key @param {() => Promise<T>} job @returns {Promise<T>}
         */
        run(key, job) {
            const running = inflight.get(key);
            if (running) return running;
            const p = job().finally(() => inflight.delete(key));
            inflight.set(key, p);
            return p;
        },
        /** @param {string} key */
        has: (key) => inflight.has(key),
    };
}

module.exports = { createSingleFlight };
