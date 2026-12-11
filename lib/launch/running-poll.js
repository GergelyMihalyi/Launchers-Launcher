// @ts-check
'use strict';

// Run poller: ids of the launchers currently RUNNING on the machine, for the "● RUNNING" badge and the "running → switch" branch of
// `launch-app` (the latter separately through `isLauncherRunning` of `running.js`). `start()`/`stop()` when the launcher window is shown/
// hidden (launch-controller callback); `setPaused(true)` while nobody looks (the screensaver — the renderer heartbeat's `idle` flag), and
// `setPaused(false)` refreshes at once. Only pushes `running-changed` on an actual Set change. Background: docs/dev/launching.md

const { RUNNING_POLL_MS } = require('../timings.js');

/**
 * @param {object} deps
 * @param {Pick<typeof import('./running.js'), 'detectRunningLaunchers'>} deps.running - `lib/launch/running.js`
 * @param {string} deps.homeDir
 * @param {() => Array<object>} deps.getLaunchers
 * @param {(msg: string) => void} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {() => any} deps.launchersPayload
 * @param {number} [deps.pollMs]
 */
function createRunningPoll({ running, homeDir, getLaunchers, log, sendToRenderer, launchersPayload, pollMs = RUNNING_POLL_MS }) {
    let runningLauncherIds = new Set();
    let timer = null;
    let started = false; // the window is shown (start → stop)
    let paused = false;  // the screensaver is up

    async function refresh({ push = true } = {}) {
        try {
            const found = await running.detectRunningLaunchers(getLaunchers(), homeDir);
            const next = new Set(found.keys());
            const sig = (s) => [...s].sort().join(',');
            const changed = sig(next) !== sig(runningLauncherIds);
            runningLauncherIds = next;
            if (changed && push) sendToRenderer('running-changed', launchersPayload());
        } catch (err) {
            log(`Running-detection error: ${err.message}`);
        }
    }

    function arm() {
        if (timer || !started || paused) return;
        refresh();
        timer = setInterval(() => refresh(), pollMs);
    }

    function disarm() {
        if (timer) {
            clearInterval(timer);
            timer = null;
        }
    }

    function start() {
        started = true;
        arm();
    }

    function stop() {
        started = false;
        disarm();
    }

    /** @param {boolean} value */
    function setPaused(value) {
        paused = !!value;
        if (paused) disarm();
        else arm();
    }

    return {
        refresh, start, stop, setPaused,
        getRunningIds: () => runningLauncherIds,
    };
}

module.exports = { createRunningPoll };
