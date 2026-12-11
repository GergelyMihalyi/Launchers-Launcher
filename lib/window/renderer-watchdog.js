// @ts-check
'use strict';

// The renderer hang watchdog: the renderer's INPUT loop (renderer/heartbeat.js, from `pollGamepad`) sends `renderer-heartbeat`
// `{ idle, hidden }` at most every 5 s and at once on a visibility / screensaver change; main keeps ONE timeout that each beat re-arms
// (no polling). Chromium's own hang monitor (`unresponsive`) is driven by input events sent to the page — this kiosk reads its pads with the
// Gamepad API, so that practically never fires. Armed only after a beat of the current page (a renderer that never started is
// lib/startup/renderer-start-check.js's case) and only while the last beat said visible, the window is shown and not minimized, and no
// launch session runs (behind a game the renderer's loop is parked or rAF-paused — a game session never triggers it); when the window comes
// back (shown / restored / focused — the startup reveal, the return from a game) it is armed again without waiting for a beat, so a page that
// hung while the window was away is caught too. On timeout a one-shot probe (`executeJavaScript`, capped)
// tells the cases apart: no answer = the main thread hangs, frames but no beat = the input loop died → `log.error` +
// `forcefullyCrashRenderer()` → lib/window/main-window.js's crash path reloads the page and counts it (repeated → safe mode); no frame (the
// compositor stopped drawing the window while the loop waited on rAF — a screen turned off right after a press) = paused, not hung → the
// timeout is re-armed; a hidden page → disarmed until the next beat.
// `onIdleChange(idle)` (optional): called only when the beats' `idle` flag (the screensaver is up) changes — and with `false` when the page
// goes away — so a main-side poller can pause during the screensaver (main.js: the running-launcher poll, lib/launch/running-poll.js).
// Background: docs/dev/infrastructure.md#stability-safe-mode-fatal-errors-gpu-fallback

const { RENDERER_HEARTBEAT_TIMEOUT_MS, RENDERER_PROBE_TIMEOUT_MS, RENDERER_PROBE_FRAME_WAIT_MS } = require('../timings.js');
const { requireDeps } = require('../ipc/require-deps.js');

/**
 * Pure: does the timeout run (after a beat / when it fires)?
 * @param {{ hidden: boolean, windowShown: boolean, busy: boolean }} s
 */
function watchdogShouldArm({ hidden, windowShown, busy }) {
    return !hidden && windowShown && !busy;
}

/**
 * The probe run in the page (main world): `'hidden'`, or whether a frame comes within `frameWaitMs`.
 * @param {number} frameWaitMs
 */
function probeScript(frameWaitMs) {
    return `document.hidden ? 'hidden' : new Promise((resolve) => { requestAnimationFrame(() => resolve('frames'));`
        + ` setTimeout(() => resolve('no-frames'), ${frameWaitMs}); })`;
}

/**
 * Pure: the probe's outcome → what to do.
 * @param {{ timedOut?: boolean, error?: string, answer?: unknown }} r
 * @returns {{ action: 'crash' | 'rearm' | 'disarm', why: string }}
 */
function probeVerdict(r) {
    if (r.timedOut) return { action: 'crash', why: 'its main thread does not answer' };
    if (r.error !== undefined) return { action: 'disarm', why: `the page went away (${r.error})` };
    if (r.answer === 'hidden') return { action: 'disarm', why: 'the page is hidden' };
    if (r.answer === 'no-frames') return { action: 'rearm', why: 'the page draws no frames (paused, not hung)' };
    return { action: 'crash', why: 'it draws frames but its input loop stopped' };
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
 * @param {((msg: string) => void) & { warn: (msg: string) => void, error: (msg: string) => void }} deps.log
 * @param {() => any} deps.getWindow the launcher's BrowserWindow (or null)
 * @param {() => boolean} deps.isBusy a launch session runs (main.js: `launchSequenceActive`)
 * @param {(idle: boolean) => void} [deps.onIdleChange] the screensaver came up / went (see the header)
 * @param {number} [deps.timeoutMs]
 * @param {number} [deps.probeTimeoutMs]
 * @param {number} [deps.frameWaitMs]
 * @param {{ set: (fn: () => void, ms: number) => any, clear: (t: any) => void }} [deps.timers]
 */
function createRendererWatchdog(deps) {
    const {
        log, getWindow, isBusy, onIdleChange = () => {},
        timeoutMs = RENDERER_HEARTBEAT_TIMEOUT_MS, probeTimeoutMs = RENDERER_PROBE_TIMEOUT_MS,
        frameWaitMs = RENDERER_PROBE_FRAME_WAIT_MS, timers = defaultTimers,
    } = deps;
    requireDeps(deps, ['log', 'getWindow', 'isBusy'], 'createRendererWatchdog');

    let timer = null;
    let beats = 0; // a beat during the probe makes its result stale
    let pageBeaten = false; // the current page beat at least once
    let lastHidden = true;
    let idle = false;
    let pausedNoted = false; // the "no frames" warning once per streak

    const liveWindow = () => {
        const win = getWindow();
        return win && !win.isDestroyed() ? win : null;
    };
    const windowShown = () => {
        const win = liveWindow();
        return !!win && win.isVisible() && !win.isMinimized();
    };
    const shouldArm = () => watchdogShouldArm({ hidden: lastHidden, windowShown: windowShown(), busy: isBusy() });

    function disarm() {
        if (timer) { timers.clear(timer); timer = null; }
    }

    function arm() {
        disarm();
        timer = timers.set(() => {
            timer = null;
            onTimeout().catch((err) => log.error(`[renderer] watchdog error: ${err && err.message ? err.message : err}`));
        }, timeoutMs);
    }

    function setIdle(next) {
        if (next === idle) return;
        idle = next;
        onIdleChange(idle);
    }

    /** @param {any} win @returns {Promise<{ timedOut?: boolean, error?: string, answer?: unknown }>} */
    function probe(win) {
        return new Promise((resolve) => {
            const t = timers.set(() => resolve({ timedOut: true }), probeTimeoutMs);
            Promise.resolve()
                .then(() => win.webContents.executeJavaScript(probeScript(frameWaitMs)))
                .then((answer) => { timers.clear(t); resolve({ answer }); },
                    (err) => { timers.clear(t); resolve({ error: String(err && err.message ? err.message : err) }); });
        });
    }

    async function onTimeout() {
        if (!shouldArm()) return; // the window went away / a launch began: disarmed until the next beat / the window's return
        const win = liveWindow();
        const seq = beats;
        const verdict = probeVerdict(await probe(win));
        if (beats !== seq || timer) return; // a beat came meanwhile — it re-armed (or disarmed) by itself
        if (verdict.action === 'disarm') return;
        if (verdict.action === 'rearm') {
            if (!pausedNoted) log.warn(`[renderer] no heartbeat for ${Math.round(timeoutMs / 1000)} s, but ${verdict.why} — checking again`);
            pausedNoted = true;
            arm();
            return;
        }
        if (!shouldArm() || win.isDestroyed()) return; // a launch began during the probe
        log.error(`[renderer] no heartbeat for ${Math.round(timeoutMs / 1000)} s and ${verdict.why} — crashing the renderer (the crash `
            + 'guard reloads it)');
        win.webContents.forcefullyCrashRenderer();
    }

    // The page is gone or reloading: its successor proves itself with its own first beat.
    function pageReset() {
        disarm();
        pageBeaten = false;
        lastHidden = true;
        setIdle(false);
    }

    // The window came back: a page that beat before is watched again without a fresh beat (it may have hung while the window was hidden /
    // behind a game). Its last `hidden` may predate the show — the probe asks the page itself.
    function onWindowBack() {
        if (!pageBeaten || timer || !windowShown() || isBusy()) return;
        lastHidden = false;
        arm();
    }

    return {
        /** One `renderer-heartbeat` (validated by lib/ipc/diagnostics-ipc.js). @param {{ idle: boolean, hidden: boolean }} beat */
        beat({ idle: beatIdle, hidden }) {
            beats++;
            pageBeaten = true;
            pausedNoted = false;
            lastHidden = hidden;
            setIdle(beatIdle);
            if (shouldArm()) arm();
            else disarm();
        },
        /** Wires the launcher window (main.js `createMainWindow` `watchers`). @param {any} win */
        watch(win) {
            win.webContents.on('render-process-gone', pageReset);
            win.webContents.on('did-start-loading', pageReset);
            for (const event of ['show', 'restore', 'focus']) win.on(event, onWindowBack);
        },
        isArmed: () => !!timer,
    };
}

module.exports = { createRendererWatchdog, watchdogShouldArm, probeVerdict, probeScript };
