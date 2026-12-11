// @ts-check
'use strict';

// The launch requests in flight: one `launch-app` / `launch-game` call is one request, and only the NEWEST one may still spawn. A request
// may wait before its spawn (a ROM checked on a sleeping NAS, a first-run config written, a running launcher closed); a cancel on the
// loading screen (hold ○) or a newer request makes it stale, and its spawn / switch is then dropped — the user is already back on the home
// screen. The request travels with the handler's async chain (AsyncLocalStorage), so no handler has to pass it on. `preparing()`: the
// newest request has not reached its spawn / switch yet — a cancel then has no process of its own (the tracked child is the PREVIOUS game's).
// Background: docs/dev/launching.md#cancel-resume-session-summary

const { AsyncLocalStorage } = require('node:async_hooks');

/** @param {{ log: (msg: string) => void }} deps */
function createLaunchRequests({ log }) {
    /** @type {AsyncLocalStorage<number>} */
    const current = new AsyncLocalStorage();
    let latest = 0;
    let reached = 0;

    return {
        /**
         * Runs a launch handler as a new request — every earlier one goes stale.
         * @template T @param {() => T} fn @returns {T}
         */
        run: (fn) => current.run(++latest, fn),
        /** A cancel: every request in flight goes stale. */
        cancel: () => { latest += 1; },
        /** The newest request is still before its spawn / switch (call BEFORE `cancel()`). */
        preparing: () => reached !== latest,
        /**
         * `fn`, dropped when called from a stale request (called outside of any request — e.g. Steam opened by the frame generation
         * setup — it always runs). `reaches`: the call is the request's spawn / switch (`preparing()` ends).
         * @template {(...args: any[]) => any} F @param {string} what @param {F} fn @param {{ reaches?: boolean }} [opts] @returns {F}
         */
        guard: (what, fn, { reaches = false } = {}) => /** @type {F} */ ((...args) => {
            const id = current.getStore();
            if (id !== undefined && id !== latest) {
                log(`Launch dropped (${what}): cancelled or replaced while it was being prepared`);
                return undefined;
            }
            if (reaches && id !== undefined) reached = id;
            return fn(...args);
        }),
    };
}

module.exports = { createLaunchRequests };
