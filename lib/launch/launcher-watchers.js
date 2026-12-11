// @ts-check
'use strict';

// What runs in the background only while the launcher window is in front (the launch controller's `onLauncherShown` /
// `onLauncherHidden` hooks + the startup): the "● RUNNING" poller, the launcher install recheck and the evdev controller watcher (PS
// combo). With the window hidden (a game runs) the poller stops; the evdev watcher keeps running only for the PS + Select force close
// (the `forceCloseCombo` pref). Background: docs/dev/launching.md

const { requireDeps } = require('../ipc/require-deps.js');

/**
 * @param {Object} deps
 * @param {{ start: () => void, stop: () => void }} deps.runningPoll lib/launch/running-poll.js
 * @param {{ refreshIfStale: () => void }} deps.launcherInstall lib/launcher-list/launcher-install-state.js
 * @param {{ start: () => void, stop: () => void }} deps.evdevPads lib/evdev/evdev-pads.js
 * @param {{ getForceCloseCombo: () => boolean }} deps.prefs lib/prefs.js
 * @param {boolean} [deps.safe] safe mode: the evdev watcher never starts
 */
function createLauncherWatchers(deps) {
    requireDeps(deps, ['runningPoll', 'launcherInstall', 'evdevPads', 'prefs'], 'createLauncherWatchers');
    const { runningPoll, launcherInstall, evdevPads, prefs, safe = false } = deps;
    return {
        onShown() {
            runningPoll.start();
            launcherInstall.refreshIfStale(); // a launcher's program removed while the window was away (also the startup check)
            if (!safe) evdevPads.start();
        },
        onHidden() {
            runningPoll.stop();
            // started here too (idempotent): a session taken over at startup (lib/launch/session-handoff.js) hides without a shown first
            if (!prefs.getForceCloseCombo()) evdevPads.stop();
            else if (!safe) evdevPads.start();
        },
    };
}

module.exports = { createLauncherWatchers };
