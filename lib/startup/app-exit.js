// @ts-check
'use strict';

// The launcher's deliberate exits: the stop steps every `app.exit()` path must run itself (it skips `will-quit`), and the relaunch by
// the watcher's exit-code convention. Under bin/launchers-launcher-watcher.sh (`LAUNCHERS_LAUNCHER_SUPERVISED=1` in the env) a relaunch
// is only `app.exit(75)`: the watcher starts the next run itself, so it stays that run's parent — its crash restart and its lock file
// (the BT trigger's "already running" check) cover the new run too. `app.relaunch()` made the new run an orphan the watcher no longer
// tracked (it had removed the lock when the old run exited). Without the watcher (`npm start`, a direct start) `app.relaunch()` +
// `app.exit(0)`, as before. Side-effect free: `bootstrap.js` requires it early. Background: docs/dev/install-update.md#bin-scripts-and-where-they-run-from

/** The watcher's "start me again" exit code — mirrored by `RELAUNCH_RC` in bin/launchers-launcher-watcher.sh (test/startup/app-exit.test.js). */
const RELAUNCH_EXIT_CODE = 75;
/** Exported by the watcher for the run it starts. */
const SUPERVISED_ENV = 'LAUNCHERS_LAUNCHER_SUPERVISED';

/** @typedef {{ relaunch: () => void, exit: (code?: number) => void }} ExitingApp the part of Electron's `app` used here */

/**
 * Ends this run so that a new one starts.
 * @param {ExitingApp} app
 * @param {NodeJS.ProcessEnv} [env]
 */
function relaunchApp(app, env = process.env) {
    if (env[SUPERVISED_ENV] === '1') {
        app.exit(RELAUNCH_EXIT_CODE);
        return;
    }
    app.relaunch();
    app.exit(0);
}

/**
 * @param {Object} deps
 * @param {ExitingApp} deps.app
 * @param {((msg: string) => void) & { error?: (msg: string) => void }} deps.log
 * @param {Array<() => void>} deps.stopSteps the services' stop steps (main.js) — each runs even if one before it throws; they are only
 *   called at an exit, so they may reference services built after this factory
 * @param {NodeJS.ProcessEnv} [deps.env]
 */
function createAppExit({ app, log, stopSteps, env = process.env }) {
    const logError = typeof log.error === 'function' ? log.error : log;

    function forceQuitCleanup() {
        for (const step of stopSteps) {
            try {
                step();
            } catch (err) {
                logError(`[exit] a stop step failed: ${(err && /** @type {Error} */ (err).stack) || err}`);
            }
        }
    }

    /** @param {string} reason @param {(msg: string) => void} [logFn] */
    function relaunch(reason, logFn = log) {
        logFn(reason);
        forceQuitCleanup();
        relaunchApp(app, env);
    }

    return { forceQuitCleanup, relaunch };
}

module.exports = { RELAUNCH_EXIT_CODE, SUPERVISED_ENV, relaunchApp, createAppExit };
