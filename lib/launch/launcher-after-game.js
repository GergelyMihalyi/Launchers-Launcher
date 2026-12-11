// @ts-check
'use strict';

// Closes the launcher a game was played THROUGH once the game is over and the launcher is back (the registry's `outlivesGame` sources —
// RecompLauncher: its `--play` instance stays running after the game), unless the player keeps it open (the `launcherStayOpen` pref, the
// launcher menu's row). `LAUNCHER_AFTER_GAME_CLOSE_MS` after the return first (it books the playtime and copies the save after the
// game); a new launch meanwhile cancels it, and so does the descriptor's `afterGame.keepReason(id)` (its setup page may be open, a game of
// it runs). The close itself: lib/launch/launcher-close.js. Never throws. Background: docs/dev/launching.md#closing-the-launcher-after-the-game

const { parseGameKey } = require('../../shared/game-key.js');
const { OUTLIVES_GAME_IDS } = require('../../shared/launcher-registry.js');
const { LAUNCHER_AFTER_GAME_CLOSE_MS } = require('../timings.js');

/** @typedef {import('../types.js').Launcher} Launcher */

/**
 * @param {Object} deps
 * @param {(id: string) => (Launcher|undefined)} deps.findLauncher   the ADDED launcher of that id
 * @param {(launcher: Launcher) => Promise<{ running: boolean }>} deps.isLauncherRunning
 * @param {(launcher: Launcher) => Promise<boolean>} deps.closeLauncher   lib/launch/launcher-close.js
 * @param {(id: string) => boolean} deps.stayOpen   the player keeps this launcher open (the `launcherStayOpen` pref)
 * @param {(id: string, gameId: string) => string} deps.keepReason   why not to close it now ('' = close) — the descriptor's `afterGame`
 * @param {(msg: string) => void} deps.log
 * @param {number} [deps.delayMs]
 * @param {(fn: () => void, ms: number) => any} [deps.setTimer] for tests
 * @param {(t: any) => void} [deps.clearTimer] for tests
 */
function createLauncherAfterGame(deps) {
    const {
        findLauncher, isLauncherRunning, closeLauncher, stayOpen, keepReason, log,
        delayMs = LAUNCHER_AFTER_GAME_CLOSE_MS, setTimer = setTimeout, clearTimer = clearTimeout,
    } = deps;
    let timer = null;
    // Bumped by every cancel: a close still waiting on its running-check gives up when a launch came meanwhile.
    let generation = 0;

    /** A launch starts (or a session ends): no close is pending any more. */
    function cancel() {
        generation += 1;
        if (timer) { clearTimer(timer); timer = null; }
    }

    /** @param {string} id @param {string} gameId @param {number} gen */
    async function closeIfIdle(id, gameId, gen) {
        const launcher = findLauncher(id);
        if (!launcher) return;
        const name = launcher.name || id;
        const reason = keepReason(id, gameId);
        if (reason) {
            log(`${name} stays open after the game: ${reason}`);
            return;
        }
        const status = await isLauncherRunning(launcher);
        if (!status.running || gen !== generation) return;
        log(`Closing ${name} after the game (the launcher menu's "keep open" is off)`);
        await closeLauncher(launcher);
    }

    /**
     * A session is over and the launcher is back (lib/launch/launch-return.js): its launcher closes after the delay, if it is one that
     * may outlive its game and the player did not keep it open.
     * @param {string|null} appId the closed session's app id (`<source>-game-<id>`)
     */
    function gameEnded(appId) {
        cancel();
        const key = parseGameKey(appId);
        if (!key || !OUTLIVES_GAME_IDS.includes(key.source)) return;
        try {
            if (stayOpen(key.source)) return;
        } catch {
            return;
        }
        const gen = generation;
        timer = setTimer(() => {
            timer = null;
            closeIfIdle(key.source, key.id, gen).catch((err) => log(`Closing ${key.source} after the game failed: ${err && err.message}`));
        }, delayMs);
    }

    return { gameEnded, cancel };
}

module.exports = { createLauncherAfterGame };
