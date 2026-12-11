// @ts-check
'use strict';

// Did the renderer come up? A start is healthy only once the UI reported `launchersRendered` (the startup timeline's `startup-mark`) and the
// renderer then lived `HEALTHY_AFTER_MS` — a page that loads but never renders is not one: a syntax / import error in ANY renderer module
// stops the whole ES-module graph (no UI, no fatal overlay, no PS + ○), while the page itself loads fine. No `launchersRendered` within
// `RENDERER_START_TIMEOUT_MS`, counted from the later of the window reveal and the last page load (the page loads while the window still
// waits hidden for the startup outputs — a slow switch must not count): a valid self-update rollback marker → `git reset --keep` + relaunch;
// none → ONE page reload, then a quiet give-up (the start-attempt counter of lib/startup/safe-mode.js brings safe mode on the next starts).
// The marker is cleared only at the healthy point (bootstrap.js's fatal handler rolls back with it until then), and `rollbackNow` lets the
// renderer crash guard (lib/window/window-services.js) roll back a renderer that keeps crashing before it came up.
// Background: docs/dev/infrastructure.md#stability-safe-mode-fatal-errors-gpu-fallback

const { RENDERER_START_TIMEOUT_MS } = require('../timings.js');
const { HEALTHY_AFTER_MS, markHealthy: defaultMarkHealthy } = require('./safe-mode.js');
const selfUpdate = require('../update/self-update.js');
const { requireDeps } = require('../ipc/require-deps.js');

// Page reloads of the start check per run (the crash guard's reloads are its own).
const MAX_START_RELOADS = 1;

/**
 * Pure: the start timeout passed without `launchersRendered` — what now.
 * @param {{ rollbackAvailable: boolean, reloadsDone: number, maxReloads?: number }} s
 * @returns {'rollback' | 'reload' | 'give-up'}
 */
function startTimeoutAction({ rollbackAvailable, reloadsDone, maxReloads = MAX_START_RELOADS }) {
    if (rollbackAvailable) return 'rollback';
    return reloadsDone < maxReloads ? 'reload' : 'give-up';
}

const defaultTimers = {
    /** @param {() => void} fn @param {number} ms */
    set(fn, ms) {
        const t = setTimeout(fn, ms);
        if (t && typeof t.unref === 'function') t.unref();
        return t;
    },
    /** @param {any} t */
    clear(t) { clearTimeout(t); },
};

/**
 * @param {Object} deps
 * @param {((msg: string) => void) & { error: (msg: string) => void }} deps.log
 * @param {{ get: (key: string, def?: any) => any, set: (key: string, value: any) => void }} deps.config the rollback marker's store
 * @param {string} deps.repoRoot the repo the rollback resets
 * @param {{ onMark: (fn: (name: string) => void) => void }} deps.startupTimeline its `launchersRendered` = the UI came up
 * @param {(fn: () => void) => void} deps.afterReveal runs `fn` once the window is shown (lib/startup/window-reveal.js)
 * @param {(reason: string) => void} deps.relaunch main.js's relaunch (the watcher's exit-code convention)
 * @param {() => void} [deps.markHealthy] default: lib/startup/safe-mode.js
 * @param {() => Promise<boolean>} [deps.performRollback] default: lib/update/self-update.js `performPendingRollback`
 * @param {number} [deps.timeoutMs]
 * @param {number} [deps.healthyAfterMs]
 * @param {{ set: (fn: () => void, ms: number) => any, clear: (t: any) => void }} [deps.timers]
 */
function createRendererStartCheck(deps) {
    const {
        log, config, repoRoot, startupTimeline, afterReveal, relaunch,
        markHealthy = defaultMarkHealthy,
        performRollback = () => selfUpdate.performPendingRollback(repoRoot, log),
        timeoutMs = RENDERER_START_TIMEOUT_MS, healthyAfterMs = HEALTHY_AFTER_MS, timers = defaultTimers,
    } = deps;
    requireDeps(deps, ['log', 'config', 'repoRoot', 'startupTimeline', 'afterReveal', 'relaunch'], 'createRendererStartCheck');

    /** @type {'waiting' | 'rolling-back' | 'gave-up' | 'rendered' | 'healthy'} */
    let phase = 'waiting';
    let revealed = false;
    let reloadsDone = 0;
    let rollbackTried = false;
    let startTimer = null;
    let healthyTimer = null;
    /** @type {any} the watched `webContents` */
    let contents = null;

    const seconds = Math.round(timeoutMs / 1000);
    const hasRollbackMarker = () => selfUpdate.isValidRollbackTarget(config.get('pendingUpdateRollback', null));

    function armStartTimer() {
        if (startTimer) timers.clear(startTimer);
        startTimer = timers.set(() => {
            startTimer = null;
            onStartTimeout().catch((err) => log.error(`[renderer] start check error: ${err && err.message ? err.message : err}`));
        }, timeoutMs);
    }

    function cancelStartTimer() {
        if (startTimer) { timers.clear(startTimer); startTimer = null; }
    }

    // The count (re)starts at the reveal and at every page load / renderer loss after it — while the UI has not come up yet.
    function restartCount() {
        if (phase === 'waiting' && revealed) armStartTimer();
    }

    function onRendered() {
        if (phase === 'rendered' || phase === 'healthy' || phase === 'rolling-back') return;
        cancelStartTimer();
        if (phase === 'gave-up') log('[renderer] the UI came up after all');
        phase = 'rendered';
        healthyTimer = timers.set(() => {
            healthyTimer = null;
            phase = 'healthy';
            markHealthy();
            // The new code drew its UI and lived → the self-update stays (until now bootstrap.js's fatal handler / a renderer loss
            // with no re-render would roll it back; cleared at the first render, a fatal startup error 2 s later crash-looped).
            if (config.get('pendingUpdateRollback', null)) config.set('pendingUpdateRollback', null);
        }, healthyAfterMs);
    }

    // The renderer died (crash, the hang watchdog): before the healthy point the reloaded page has to come up again.
    function onGone(details) {
        if (details && details.reason === 'clean-exit') return;
        if (phase === 'rendered') {
            if (healthyTimer) { timers.clear(healthyTimer); healthyTimer = null; }
            phase = 'waiting';
        }
        restartCount();
    }

    // The self-update rollback (once per run) → rolled back + relaunching? A failure restores the phase it found.
    /** @param {string} why */
    async function runRollback(why) {
        rollbackTried = true;
        const before = phase;
        phase = 'rolling-back';
        log.error(`[renderer] ${why} after a self-update — rolling the update back`);
        let rolledBack = false;
        try {
            rolledBack = await performRollback();
        } catch (err) {
            log.error(`[renderer] rollback failed: ${err && err.message ? err.message : err}`);
        }
        if (rolledBack) {
            relaunch('renderer start check: self-update rolled back — relaunching');
            return true;
        }
        phase = before;
        return false;
    }

    async function onStartTimeout() {
        if (phase !== 'waiting') return;
        const action = startTimeoutAction({ rollbackAvailable: !rollbackTried && hasRollbackMarker(), reloadsDone });
        if (action === 'rollback') {
            if (await runRollback(`the UI did not come up within ${seconds} s (no launchersRendered)`)) return;
            await onStartTimeout(); // no rollback after all → the reload / give-up branch
            return;
        }
        if (action === 'reload') {
            reloadsDone++;
            log.error(`[renderer] the UI did not come up within ${seconds} s (no launchersRendered) — reloading the page once`);
            armStartTimer(); // also if the reload never finishes loading
            if (contents && !contents.isDestroyed()) contents.reload();
            return;
        }
        phase = 'gave-up';
        log.error('[renderer] the UI did not come up after a reload either — giving up (no more reloads; the start-attempt counter brings '
            + 'safe mode on the next starts)');
    }

    startupTimeline.onMark((name) => { if (name === 'launchersRendered') onRendered(); });

    return {
        /** Wires the launcher window (main.js `createMainWindow` `watchers`). @param {any} win */
        watch(win) {
            contents = win.webContents;
            contents.on('did-finish-load', restartCount);
            contents.on('render-process-gone', (event, details) => onGone(details));
            afterReveal(() => { revealed = true; restartCount(); });
        },
        phase: () => phase,
        /**
         * The renderer crash guard gave up before the healthy point: roll a self-update back if its marker is valid (tried once per run).
         * @returns {Promise<boolean>} rolled back (relaunching) — false: no marker / already tried / the reset failed
         */
        rollbackNow: async () => {
            if (rollbackTried || phase === 'rolling-back' || phase === 'healthy' || !hasRollbackMarker()) return false;
            return runRollback('the renderer keeps crashing');
        },
    };
}

module.exports = { createRendererStartCheck, startTimeoutAction, MAX_START_RELOADS };
