// @ts-check
'use strict';

// The launcher tiles' live state for main.js section 3: which added launchers RUN now (lib/launch/running-poll.js — the "● RUNNING"
// badge + the `launch-app` "running → switch" branch), which are not installed (./launcher-install-state.js — "Not installed"), with
// their usage, as ONE payload (`get-launchers` / `launchers-changed` / `running-changed`). Background: docs/dev/launching.md

const os = require('os');
const { requireDeps } = require('../ipc/require-deps.js');
const running = require('../launch/running.js');
const { createRunningPoll } = require('../launch/running-poll.js');
const { createLauncherInstallState } = require('./launcher-install-state.js');

/**
 * @param {Object} deps
 * @param {ReturnType<typeof import('./launcher-state.js').createLauncherState>} deps.launcherState the active launchers
 * @param {{ decorateLaunchers: (launchers: any[], runningIds: any) => any[] }} deps.usage lib/recent/usage.js
 * @param {(msg: string) => void} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 */
function createLauncherLiveState(deps) {
    requireDeps(deps, ['launcherState', 'usage', 'log', 'sendToRenderer'], 'createLauncherLiveState');
    const { launcherState, usage, log, sendToRenderer } = deps;

    // The launchers currently RUNNING on the machine; only polled while the launcher window is visible.
    const runningPoll = createRunningPoll({
        running, homeDir: os.homedir(), getLaunchers: launcherState.list, log, sendToRenderer,
        launchersPayload: () => launchersWithUsage(),
    });

    // Is every added launcher's program still on the machine (rechecked when the window shows again).
    const launcherInstall = createLauncherInstallState({ getLaunchers: launcherState.raw, sendToRenderer, launchersPayload: () => launchersWithUsage(), log });

    // The `get-launchers` / `launchers-changed` / `running-changed` payload (the launchers + their "● RUNNING" / "Not installed" state).
    function launchersWithUsage() {
        return launcherInstall.decorate(usage.decorateLaunchers(launcherState.list(), runningPoll.getRunningIds()));
    }

    // Refreshes the "● RUNNING" badges + the recently played content (the renderer re-queries it).
    function pushLauncherState() {
        sendToRenderer('running-changed', launchersWithUsage());
    }

    return { runningPoll, launcherInstall, launchersWithUsage, pushLauncherState };
}

module.exports = { createLauncherLiveState };
