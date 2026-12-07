// @ts-check
'use strict';

// Watching a process the launcher did not spawn (an already running launcher we only switched to): there is no `child.on('close')`, so
// its PID is polled with `kill(pid, 0)`, and `onEnded()` runs when it is gone — or after `externalWatchMaxMs` at the latest. Without a
// PID only a fallback timer remains: `onEnded(hideFallbackMs)` at once.
// Background: docs/dev/launching.md#switching-to-an-already-running-launcher

/**
 * @param {Object} deps
 * @param {(delayMs?: number) => void} deps.onEnded  bring the launcher back (the delay: the no-PID fallback)
 * @param {{ externalWatchMs: number, externalWatchMaxMs: number, hideFallbackMs: number }} deps.timings
 * @param {() => number} deps.now                    monotonic clock
 * @param {(msg: string) => void} deps.log
 * @param {(pid: number) => boolean} [deps.isAlive]  injectable for tests
 */
function createExternalProcessWatch(deps) {
    const { onEnded, timings: T, now, log, isAlive = pidAlive } = deps;
    let timer = null;

    function clear() {
        if (timer) { clearInterval(timer); timer = null; }
    }

    function watch(pid, appId) {
        clear();
        if (!pid) {
            log(`External process (${appId}): no PID, fallback bring-back in ${T.hideFallbackMs} ms`);
            onEnded(T.hideFallbackMs);
            return;
        }
        const startedAt = now();
        timer = setInterval(() => {
            if (isAlive(pid) && now() - startedAt < T.externalWatchMaxMs) return;
            clear();
            log(`External process (${appId}, pid ${pid}) ended — launcher back`);
            onEnded();
        }, T.externalWatchMs);
    }

    return { watch, clear };
}

function pidAlive(pid) {
    try { process.kill(pid, 0); return true; } catch (err) { return false; }
}

module.exports = { createExternalProcessWatch };
