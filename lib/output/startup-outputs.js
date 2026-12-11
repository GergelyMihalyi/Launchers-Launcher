// @ts-check
'use strict';

// Startup output application (TV CEC power-on + the monitor/audio "startup" profile) — called from `app.whenReady()` AND the
// `set-startup-monitor` handler. The dependencies (cec/displays/audio) are Electron-free lib modules required directly — no DI
// factory needed, only `log` is a parameter (optional, silent for a missing/non-function `log`). No `BrowserWindow` reference.

const cec = require('./cec.js');
const displays = require('./displays.js');
const audio = require('./audio.js');
const { withTimeout, toLogger } = require('../exec.js');
const { CEC_POWER_ON_TIMEOUT_MS, CEC_POWER_ON_VERIFY_MS, CEC_POWER_ON_TRIES, STARTUP_STEP_TIMEOUT_MS } = require('../timings.js');

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isAwake = (status) => status === 'on' || status === 'to-on';

/**
 * Powers the TV on and makes sure it heard it: `cec-ctl` exits 0 even when nobody acknowledged, so after each attempt the TV's power
 * state is asked (`CEC_POWER_ON_VERIFY_MS` later); `on` / `to-on` = done, otherwise (standby / no answer) the power-on goes out again,
 * `CEC_POWER_ON_TRIES` attempts in all. Every answer is logged — the log tells "the TV did not hear it" from "the launcher did not try".
 * A failure changes nothing else: the output switch still turns the desktop monitor off (user decision 2026-12-08). Never throws. `opts`: `verifyMs` / `tries` / `sleep` (tests).
 * @param {number|undefined} target the CEC logical address (`display.cecTarget`)
 * @param {any} log
 * @param {{ verifyMs?: number, tries?: number, sleep?: (ms: number) => Promise<unknown> }} [opts]
 * @returns {Promise<boolean>} whether the TV reported itself (waking) on
 */
async function powerOnTvVerified(target, log, opts = {}) {
    const emit = toLogger(log);
    const { verifyMs = CEC_POWER_ON_VERIFY_MS, tries = CEC_POWER_ON_TRIES, sleep = defaultSleep } = opts;
    for (let attempt = 1; attempt <= tries; attempt++) {
        try {
            await withTimeout(cec.powerOnTv(target), CEC_POWER_ON_TIMEOUT_MS, 'cec-power-on');
        } catch (err) {
            emit(`TV power-on (CEC) error: ${err && err.message ? err.message : err}`);
        }
        await sleep(verifyMs);
        const status = await cec.queryPowerStatus(target);
        if (isAwake(status)) {
            emit(`TV power-on over CEC: the TV reports "${status}" (attempt ${attempt}/${tries})`);
            return true;
        }
        emit(`TV power-on over CEC: the TV reports ${status ? `"${status}"` : 'nothing'} (attempt ${attempt}/${tries})`);
    }
    return false;
}

// TV power-on over CEC — ONLY if the startup monitor (`display.monitor`) is the connector the CEC adapter (the TV) is on. So in
// desktop mode (startup monitor = the ultrawide) the TV does not blare up needlessly. Best effort, fire-and-forget — the TV's connector
// stays `connected` even with the TV off, so no need to wait for HDMI. Called at startup (`app.whenReady`, as early as possible) AND
// on a manual change of the startup monitor (`set-startup-monitor` handler — if the user picks the TV as the active monitor, it wakes
// up just like at boot: there too BEFORE the output switch, docs/dev/output-tv.md#cec). `opts`: see `powerOnTvVerified`.
async function maybePowerOnTv(log, opts = {}) {
    const emit = toLogger(log);
    try {
        if (!await cec.cecAvailable()) {
            emit('TV power-on skipped (no CEC on this machine)');
            return;
        }
        const cfg = displays.readDisplayConfig();
        if (cfg.cecPowerOn === false) {
            emit('TV power-on skipped (display.cecPowerOn = false)');
            return;
        }
        // An explicit "the TV is my startup monitor" overrides the connector-match detection (AVR passthrough / TV already on).
        if (cfg.tvIsStartupMonitor === true) {
            emit('TV power-on over CEC (display.tvIsStartupMonitor)');
            await powerOnTvVerified(cfg.cecTarget, emit, opts);
            return;
        }
        const { monitor } = cfg;
        if (!monitor) return;
        const cecConn = await cec.cecAdapterConnector();
        if (!cecConn || cecConn !== monitor) {
            emit(`TV power-on skipped (startup monitor: ${monitor || '(none)'}, CEC adapter: ${cecConn || '(none)'})`);
            return;
        }
        emit(`TV power-on over CEC (startup monitor = CEC adapter: ${cecConn})`);
        await powerOnTvVerified(cfg.cecTarget, emit, opts);
    } catch (err) {
        emit(`TV power-on (CEC) error: ${err.message}`);
    }
}

// At startup (app.whenReady) applies the saved "startup" (TV) profile best effort, after recording the current desktop state (`desktop`
// profile, unless `pinned`). The monitor list (`kscreen-doctor -j`) is queried ONCE and both steps get it — the snapshot runs BEFORE the
// switch to the TV, so it would see the same state (~100–200 ms on the startup path). If the query fails (`null`), both retry themselves.
async function applyStartupOutputs(log) {
    const emit = toLogger(log);
    const monitors = await displays.listMonitors().catch(() => null);
    await displays.captureDesktopSnapshot(emit, { monitors });
    const cfg = displays.readDisplayConfig();
    if (!cfg.monitor && !cfg.sink) return;
    const tasks = [];
    let sinkPending = false;
    if (cfg.monitor) {
        tasks.push(withTimeout(
            displays.applyStartupMonitor(cfg.monitor, emit, { keepOthers: cfg.keepOtherMonitors === true, monitors }),
            STARTUP_STEP_TIMEOUT_MS, 'startup-monitor',
        ));
    }
    if (cfg.sink) {
        tasks.push(withTimeout(audio.applyStartupSink(cfg.sink, emit), STARTUP_STEP_TIMEOUT_MS, 'startup-sink')
            .then((applied) => { sinkPending = !applied; }));
    }
    const results = await Promise.allSettled(tasks);
    results.forEach((r) => {
        if (r.status === 'rejected') {
            emit(`Startup output error: ${r.reason}`);
        }
    });
    // The TV's HDMI sink is missing while the TV is still waking up (CEC): wait for it in the BACKGROUND — the window
    // (the caller awaits only this function) must not be held back.
    if (sinkPending) audio.waitForStartupSink(cfg.sink, emit).catch(() => {});
}

module.exports = { powerOnTvVerified, maybePowerOnTv, applyStartupOutputs };
