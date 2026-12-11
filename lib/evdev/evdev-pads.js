// @ts-check
'use strict';

// EXACT controller identification for the PS combos (PS + Circle/Triangle/Square): the Gamepad API shows no MAC, but the kernel puts the
// BT MAC into the input device's `uniq` sysfs field, and `/dev/input/eventN` is readable through logind's `uaccess` ACL (no sudo).
// On NON-BLOCKING (`O_NONBLOCK`) fds, on the main thread, it drains the events every `pollMs` (synchronous `fs.readSync` → EAGAIN) and
// tracks per device: is PS (`BTN_MODE`) held, and when was a face button last pressed. `resolveComboPad()` drains once more before
// deciding. It does not "grab". The face-button match DELIBERATELY does not filter on specific codes (driver mappings differ).
// The same drain also detects the PS + Select HOLD (`onHoldCombo`, force closing the launched app) — that one is needed while a
// game runs and the launcher window is hidden (the renderer's Gamepad API loop stops then), so main keeps the watcher running.
// New / removed pads are found by an inotify watch on `/dev/input` (+ a rare safety rescan), not by rescanning sysfs on a timer.
// Background: docs/dev/devices.md#which-pad-pressed-the-ps-combo-evdev + docs/dev/launching.md#force-close-combo-ps--select

const fs = require('fs');
const path = require('path');
const {
    EVENT_SIZE, HOLD_COMBO_MS, parseInputEvents, emptyPadState, applyEvents, checkHoldCombo, pickComboPad,
} = require('./evdev-pad-state.js');
const { listGamepadInputs } = require('./evdev-sysfs.js');
/** @typedef {import('./evdev-pad-state.js').PadState} PadState */

// The watcher's own scheduling (poller intervals — like RUNNING_POLL_MS's peers, not timeouts, so not in lib/timings.js):
// the drain interval stays short — a slower one risks the kernel's per-client evdev buffer overflowing under constant stick events. With
// no pad open there is nothing to drain: the loop sleeps until the next rescan is due, and a hotplug event wakes it.
const DRAIN_MS = 50;
// Hotplug is event-driven (`fs.watch` on devRoot): a sysfs rescan only on an `eventN` node change, once more `SETTLE_RESCAN_MS` after
// it (udev applies the uaccess ACL a moment after the node appears — measured ~55 ms), and every `SAFETY_RESCAN_MS` against a missed
// event. Without inotify (`fs.watch` throws or fails later) the old timer: every `FALLBACK_RESCAN_MS`.
const SETTLE_RESCAN_MS = 1000;
const SAFETY_RESCAN_MS = 30000;
const FALLBACK_RESCAN_MS = 2000;
const EVENT_NODE_RE = /^event\d+$/;

/**
 * @param {Object} [deps]
 * @param {import('../types.js').Logger} [deps.log]
 * @param {string} [deps.sysRoot]
 * @param {string} [deps.devRoot]
 * @param {number} [deps.pollMs] the drain interval (while a pad is open or a rescan is pending)
 * @param {number} [deps.rescanMs] the periodic rescan when there is no inotify watch
 * @param {number} [deps.safetyRescanMs] the periodic rescan next to a working watch
 * @param {number} [deps.settleRescanMs] the follow-up rescan after a hotplug event
 * @param {typeof fs.watch} [deps.watch] overridable for tests
 * @param {() => number} [deps.now]
 * @param {(pad: { mac: string|null, name: string }) => void} [deps.onHoldCombo]  PS + Select held for `holdComboMs` on a pad
 * @param {number} [deps.holdComboMs]
 */
function createEvdevPads({
    log = () => {}, sysRoot = '/sys/class/input', devRoot = '/dev/input',
    pollMs = DRAIN_MS, rescanMs = FALLBACK_RESCAN_MS, safetyRescanMs = SAFETY_RESCAN_MS, settleRescanMs = SETTLE_RESCAN_MS,
    watch = fs.watch, now = () => performance.now(),
    onHoldCombo = () => {}, holdComboMs = HOLD_COMBO_MS,
} = {}) {
    /** @type {Map<string, { fd: number, mac: string|null, name: string, state: PadState }>} */
    const devices = new Map(); // eventPath -> open device
    /** @type {Set<string>} */
    const failedPaths = new Set(); // already failed to open once (e.g. EACCES) — logged once per appearance, not on every rescan
    /** @type {Set<string>} */
    const unopened = new Set(); // gamepad nodes the last rescan could not open — a `change` on one (udev's ACL) rescans
    const buf = Buffer.alloc(EVENT_SIZE * 64);
    /** @type {any} */
    let pollTimer = null;
    let running = false;
    /** @type {fs.FSWatcher|null} */
    let watcher = null;
    let watchFailLogged = false;
    let nextRescanAt = 0;
    /** @type {number|null} */
    let settleAt = null; // the pending follow-up rescan after a hotplug event

    /** @param {string} p */
    function closeDevice(p) {
        const d = devices.get(p);
        if (!d) return;
        try { fs.closeSync(d.fd); } catch { /* already closed */ }
        devices.delete(p);
    }

    function rescan() {
        nextRescanAt = now() + (watcher ? safetyRescanMs : rescanMs);
        // While a follow-up is still due, a failed open is most likely udev's ACL not applied yet — logged only if it still fails then.
        const settling = settleAt !== null;
        const found = listGamepadInputs(sysRoot, devRoot);
        const foundPaths = new Set(found.map((f) => f.eventPath));
        for (const p of Array.from(devices.keys())) {
            if (!foundPaths.has(p)) closeDevice(p);
        }
        for (const p of Array.from(failedPaths)) {
            if (!foundPaths.has(p)) failedPaths.delete(p); // gone: a later device on the same node number gets its own log line
        }
        unopened.clear();
        for (const f of found) {
            if (devices.has(f.eventPath)) continue;
            try {
                const fd = fs.openSync(f.eventPath, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
                devices.set(f.eventPath, { fd, mac: f.mac, name: f.name, state: emptyPadState() });
                failedPaths.delete(f.eventPath);
                log(`[evdev-pads] watching: ${f.name || '?'} (${f.mac || 'no MAC'}) — ${f.eventPath}`);
            } catch (err) {
                unopened.add(f.eventPath);
                if (!settling && !failedPaths.has(f.eventPath)) {
                    failedPaths.add(f.eventPath);
                    log(`[evdev-pads] cannot open: ${f.eventPath}: ${err && err.message}`);
                }
            }
        }
    }

    // inotify on devRoot: an `eventN` node created / removed (`rename`) → rescan at the next drain tick (a burst of nodes = one rescan)
    // + a follow-up; an attribute change (`change`) only matters on a gamepad node we could not open yet — that is udev applying the
    // ACL. Writes to an open node (rumble, LEDs) are `change` events too, and are ignored.
    /** @param {string} type @param {string|Buffer|null} filename */
    function onDevEvent(type, filename) {
        const name = filename == null ? null : String(filename);
        // the watched folder itself removed / moved (libuv names it by its basename): the watch is dead → the periodic rescan
        if (type === 'rename' && name === path.basename(devRoot)) { watchFailed(new Error('the folder was removed')); return; }
        if (name !== null && !EVENT_NODE_RE.test(name)) return; // js0, mouse0, by-id/ …
        const t = now();
        if (type === 'rename' || name === null) {
            nextRescanAt = Math.min(nextRescanAt, t);
            settleAt = t + settleRescanMs;
        } else if (unopened.has(path.join(devRoot, name))) {
            nextRescanAt = Math.min(nextRescanAt, t);
        } else {
            return;
        }
        if (running) arm(0); // an idle loop may be asleep for the safety interval
    }

    function stopWatch() {
        if (!watcher) return;
        try { watcher.close(); } catch { /* already closed */ }
        watcher = null;
    }

    /** @param {unknown} err */
    function watchFailed(err) {
        stopWatch();
        nextRescanAt = Math.min(nextRescanAt, now() + rescanMs);
        if (running) arm(nextDelay());
        if (watchFailLogged) return;
        watchFailLogged = true;
        log(`[evdev-pads] no hotplug watch on ${devRoot} (${err && /** @type {any} */ (err).message}) — rescanning every ${rescanMs} ms`);
    }

    function startWatch() {
        try {
            watcher = watch(devRoot, { persistent: false }, onDevEvent);
            watcher.on('error', watchFailed);
        } catch (err) {
            watchFailed(err);
        }
    }

    function drain() {
        const t = now();
        for (const [p, d] of Array.from(devices.entries())) {
            for (;;) {
                let n;
                try {
                    n = fs.readSync(d.fd, buf, 0, buf.length, null);
                } catch (err) {
                    if (err && err.code === 'EAGAIN') break;
                    closeDevice(p); // ENODEV — disconnected
                    break;
                }
                if (!n) break;
                applyEvents(d.state, parseInputEvents(buf, n), t);
                if (n < buf.length) break;
            }
            if (devices.has(p) && checkHoldCombo(d.state, t, holdComboMs)) {
                log(`[evdev-pads] PS + Select held: ${d.name || '?'} (${d.mac || 'no MAC'})`);
                try { onHoldCombo({ mac: d.mac, name: d.name }); } catch (err) { log(`[evdev-pads] hold-combo handler error: ${err && err.message}`); }
            }
        }
    }

    function tick() {
        const t = now();
        const settleDue = settleAt !== null && t >= settleAt;
        if (settleDue) settleAt = null;
        if (settleDue || t >= nextRescanAt) rescan();
        drain();
    }

    // The next tick: every `pollMs` while there is something to drain or a rescan to follow up, else when the next rescan is due.
    function nextDelay() {
        if (devices.size || unopened.size || settleAt !== null) return pollMs;
        return Math.max(pollMs, nextRescanAt - now());
    }

    /** @param {number} delay */
    function arm(delay) {
        if (pollTimer) clearTimeout(pollTimer);
        pollTimer = setTimeout(() => {
            pollTimer = null;
            tick();
            if (running) arm(nextDelay());
        }, delay);
        if (typeof pollTimer.unref === 'function') pollTimer.unref();
    }

    function start() {
        if (running) return;
        running = true;
        startWatch(); // before the first rescan: a node appearing in between is not missed
        rescan();
        arm(nextDelay());
    }

    function stop() {
        running = false;
        if (pollTimer) clearTimeout(pollTimer);
        pollTimer = null;
        stopWatch();
        settleAt = null;
        for (const p of Array.from(devices.keys())) closeDevice(p);
    }

    /** @returns {{ ok: boolean, matched: boolean, mac: string|null }} */
    function resolveComboPad() {
        if (!devices.size) {
            rescan();
            if (running && devices.size) arm(pollMs); // an idle loop drains again
        }
        drain();
        const list = Array.from(devices.values()).map((d) => ({ mac: d.mac, state: d.state }));
        if (!list.length) return { ok: false, matched: false, mac: null };
        return { ok: true, ...pickComboPad(list, now()) };
    }

    return { start, stop, resolveComboPad, tick };
}

module.exports = {
    DRAIN_MS, SETTLE_RESCAN_MS, SAFETY_RESCAN_MS, FALLBACK_RESCAN_MS,
    createEvdevPads,
};
