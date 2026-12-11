// @ts-check
'use strict';

// Main-side gate for the heavy library scans of ONE lane (lib/scan/scan-lanes.js): one long-lived scan child process (`scan-child.js`),
// `scan(source, args)` returns a Promise — the main process does NOT block during the scan. The child starts lazily. Per-request timeout
// (`SCAN_JOB_TIMEOUT_MS`): the stuck request fails, its source rests for `SCAN_SOURCE_PAUSE_MS`, the child is SIGKILLed, and the requests
// queued behind it go to a fresh child. Error / unexpected exit → the pending requests are rejected, the next `scan()` starts a new child;
// after `MAX_RESPAWNS` consecutive errors it fails IMMEDIATELY for `SCAN_WORKER_COOLDOWN_MS` (DELIBERATELY no synchronous main-process
// fallback: a stuck NFS scan would freeze the UI for minutes; in-process only if the child cannot be started at all). With no request
// for `SCAN_WORKER_IDLE_MS` the child is stopped (memory while a game runs; not a failure). The cache is NOT here: the caller wraps it in
// `createTtlCache`. Background: docs/dev/infrastructure.md#scan-child-processes

const { runScan } = require('./scan-sources.js');
const { enablePersistence } = require('./scan-meta-cache.js');
const { startScanChild } = require('./scan-child.js');
const { SCAN_JOB_TIMEOUT_MS, SCAN_SOURCE_PAUSE_MS, SCAN_WORKER_COOLDOWN_MS, SCAN_WORKER_IDLE_MS } = require('../timings.js');

const MAX_RESPAWNS = 3;

/** @typedef {{ source: string, args: any[], resolve: (v: any) => void, reject: (e: Error) => void, timer: any }} ScanJob */

/**
 * @param {Object} [deps]
 * @param {import('../types.js').Logger} [deps.log]
 * @param {string} [deps.name]                 the lane's name in the log lines
 * @param {(opts: { persistDir: string | null }) => import('./scan-child.js').ScanChild} [deps.startChild]   overridable for tests
 * @param {string | null} [deps.persistDir]    disk folder of the per-file metadata cache (`lib/scan/scan-meta-cache.js`)
 *   — `null`/missing → memory only (tests must NOT write the machine's real cache)
 * @param {number} [deps.jobTimeoutMs]         upper bound of one request (overridable for tests)
 * @param {number} [deps.sourcePauseMs]        a source that timed out rests this long (overridable for tests)
 * @param {number} [deps.cooldownMs]           pause after `MAX_RESPAWNS` errors (overridable for tests)
 * @param {number} [deps.idleMs]               an idle child is stopped after this long (overridable for tests)
 * @param {() => number} [deps.now]            monotonic clock (overridable for tests)
 */
function createScanPool({
    log = () => {}, name = 'scan', startChild = startScanChild, persistDir = null, jobTimeoutMs = SCAN_JOB_TIMEOUT_MS,
    sourcePauseMs = SCAN_SOURCE_PAUSE_MS, cooldownMs = SCAN_WORKER_COOLDOWN_MS, idleMs = SCAN_WORKER_IDLE_MS, now = () => performance.now(),
} = {}) {
    const tag = `[scan-pool ${name}]`;
    /** @type {import('./scan-child.js').ScanChild | null} */
    let child = null;
    let nextId = 1;
    let failures = 0;
    let inProcess = false;
    let cooldownUntil = 0;
    let idleTimer = null;
    /** @type {Map<string, number>} a timed-out source → until when it rests */
    const restingUntil = new Map();
    /** @type {Map<number, ScanJob>} in the order the child got them */
    const pending = new Map();

    /** @param {Error} err */
    function failAll(err) {
        for (const p of pending.values()) {
            clearTimeout(p.timer);
            p.reject(err);
        }
        pending.clear();
    }

    function clearIdleTimer() {
        if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    }

    /** @param {import('./scan-child.js').ScanChild} c */
    function kill(c) {
        try { c.terminate(); } catch (err) { /* already stopped */ }
    }

    // Nothing pending → the child is stopped after `idleMs` (a deliberate stop: the `exit` handler sees `child !== c`, so it is not
    // counted as a failure; the metadata cache is already on disk — written at the end of every scan).
    function armIdleTimer() {
        clearIdleTimer();
        if (!child || pending.size) return;
        idleTimer = setTimeout(() => {
            idleTimer = null;
            const c = child;
            if (!c || pending.size) return;
            child = null;
            log(`${tag} scan process idle — stopped (the next scan starts a new one)`);
            kill(c);
        }, idleMs);
        if (idleTimer && typeof idleTimer.unref === 'function') idleTimer.unref();
    }

    /** @param {string} reason */
    function dropChild(reason) {
        clearIdleTimer();
        child = null;
        failures++;
        const pause = failures >= MAX_RESPAWNS;
        log(`${tag} scan process stopped (${reason})${pause ? ` — ${Math.round(cooldownMs / 1000)} s pause, then a new attempt` : ''}`);
        if (pause) {
            cooldownUntil = now() + cooldownMs;
            failures = 0;
        }
        failAll(new Error(`scan process stopped: ${reason}`));
    }

    /** @param {import('./scan-child.js').ScanChild} c @param {number} id @param {ScanJob} job */
    function post(c, id, job) {
        clearTimeout(job.timer);
        job.timer = setTimeout(() => onJobTimeout(c, id), jobTimeoutMs);
        if (job.timer && typeof job.timer.unref === 'function') job.timer.unref();
        c.postMessage({ id, source: job.source, args: job.args });
    }

    // A request exceeded the limit — the child is most likely stuck in a read (a sleeping NAS). Only that request fails; its source rests
    // (else every warm-up would wait the full limit on the dead mount again), the child is killed, and the requests queued behind it —
    // they never started — go to a fresh child, each with a fresh limit. Not counted against `MAX_RESPAWNS`: the resting caps the repeats.
    /** @param {import('./scan-child.js').ScanChild} c @param {number} id */
    function onJobTimeout(c, id) {
        const job = pending.get(id);
        if (child !== c || !job) return;
        pending.delete(id);
        clearIdleTimer();
        child = null;
        kill(c);
        restingUntil.set(job.source, now() + sourcePauseMs);
        const secs = Math.round(jobTimeoutMs / 1000);
        log(`${tag} timeout (${job.source}, ${secs} s) — scan process killed, the source rests ${Math.round(sourcePauseMs / 1000)} s`);
        job.reject(new Error(`scan timeout (${job.source}, ${secs} s)`));
        if (!pending.size) return;
        try {
            const next = ensureChild();
            for (const [queuedId, queued] of pending) post(next, queuedId, queued);
        } catch (err) {
            failAll(new Error(`scan process cannot start: ${err && err.message}`));
        }
    }

    function ensureChild() {
        if (child) return child;
        const c = startChild({ persistDir });
        c.on('message', (/** @type {any} */ msg) => {
            const p = pending.get(msg && msg.id);
            if (!p) return;
            pending.delete(msg.id);
            clearTimeout(p.timer);
            failures = 0; // after a successful round the respawn budget is full again
            if (msg.ok) p.resolve(msg.result);
            else p.reject(new Error(msg.error || 'scan error'));
            armIdleTimer();
        });
        c.on('error', (/** @type {any} */ err) => { if (child === c) dropChild(err && err.message); });
        c.on('exit', (/** @type {number | string} */ code) => { if (child === c) dropChild(`exit ${code}`); });
        child = c;
        return c;
    }

    /**
     * @param {string} source a key of `lib/scan/scan-sources.js` `SCAN_SOURCES`
     * @param {any[]} [args]
     * @returns {Promise<any>}
     */
    function scan(source, args = []) {
        if (now() < (restingUntil.get(source) || 0)) {
            return Promise.reject(new Error(`scan source resting after a timeout: ${source}`));
        }
        if (!inProcess && now() < cooldownUntil) {
            return Promise.reject(new Error(`scan process paused (repeated error): ${source}`));
        }
        if (!inProcess) {
            try {
                clearIdleTimer();
                const c = ensureChild();
                const id = nextId++;
                return new Promise((resolve, reject) => {
                    /** @type {ScanJob} */
                    const job = { source, args, resolve, reject, timer: null };
                    pending.set(id, job);
                    post(c, id, job);
                });
            } catch (err) {
                inProcess = true;
                log(`${tag} scan process cannot start (${err && err.message}) — in-process mode`);
            }
        }
        try {
            enablePersistence(persistDir);
            return Promise.resolve(runScan(source, args));
        } catch (err) {
            return Promise.reject(err);
        }
    }

    // The quit cleanup (`forceQuitCleanup`): SIGKILL — the app's exit never waits for a scan, not even one stuck on a dead mount.
    function terminate() {
        clearIdleTimer();
        const c = child;
        child = null;
        failAll(new Error('scan pool stopped'));
        if (c) kill(c);
    }

    return { scan, terminate, isInProcess: () => inProcess };
}

module.exports = { createScanPool, MAX_RESPAWNS };
