// @ts-check
'use strict';

// Display handling: applying the "startup" (TV) profile, snapshotting/restoring the "desktop" profile and reading/writing the `display`
// key. Monitor query/switching lives in a DE-specific backend (KDE → ./displays-kde.js, GNOME → ./displays-gnome.js); this file holds
// the DE-independent logic (`LayoutPlan`) + the public API.

const config = require('../config/config.js');
const { execFileAsync, PACTL_OPTS, logError, toLogger } = require('../exec.js');
const { desktopEnv } = require('../desktop-env.js');
const { MONITOR_RESTORE_RETRY_MS, MONITOR_RESTORE_RETRY_TRIES } = require('../timings.js');
const kdeDisplays = require('./displays-kde.js');
const gnomeDisplays = require('./displays-gnome.js');

/**
 * DE-independent description of a monitor switch: the `order` outputs turned on, in this order (the first is the primary),
 * the `disable` outputs turned off, the rest left alone.
 * @typedef {{ order: string[], disable: string[] }} LayoutPlan
 */

/**
 * The monitor backend of one desktop — both implement every method, so they replace each other without a capability check.
 * @typedef {Object} DisplayBackend
 * @property {() => Promise<import('../types.js').Monitor[]>} listMonitors
 * @property {(plan: LayoutPlan) => Promise<void>} applyLayout
 * @property {(name: string) => Promise<{ x: number, y: number, width: number, height: number }|null>} outputGeometry null = not by coordinates
 */

/** @returns {DisplayBackend} */
function backend() {
    return desktopEnv() === 'gnome' ? gnomeDisplays : kdeDisplays;
}

// The desktop (TV-mode exit) output profile: ordered monitor connector list + sink.
// `disableOthers` (default true): a connected output not on the list (the TV) is turned off.
// `pinned` (default false): true = pinned by hand by the user (config.json) — `captureDesktopSnapshot()` then never overwrites it
// automatically (see below). Anything incomplete/invalid -> null (the caller does a logged no-op, no hard-coded fallback).
/** @returns {import('../types.js').DesktopProfile|null} */
function parseDesktopProfile(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const monitors = Array.isArray(raw.monitors)
        ? raw.monitors.filter((m) => typeof m === 'string' && m)
        : [];
    const sink = typeof raw.sink === 'string' && raw.sink ? raw.sink : null;
    if (!monitors.length && !sink) return null;
    return {
        monitors,
        sink,
        disableOthers: raw.disableOthers !== false,
        pinned: raw.pinned === true,
    };
}

// The raw `display` config object → normalized profile (pure, for tests). `monitor`/`sink`/`desktop` are ALWAYS present (null if
// missing); the TV keys (`tvIsStartupMonitor`, `cecTarget`, `standbyOnExit`, `keepOtherMonitors`, `cecPowerOn`) ONLY with a non-default
// value, so `writeDisplayConfig` does not litter the defaults. Background: docs/dev/config-keys.md#display
/** @returns {import('../types.js').DisplayConfig} */
function normalizeDisplayConfig(parsed) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { monitor: null, sink: null, desktop: null };
    }
    const out = {
        monitor: typeof parsed.monitor === 'string' ? parsed.monitor : null,
        sink: typeof parsed.sink === 'string' ? parsed.sink : null,
        desktop: parseDesktopProfile(parsed.desktop),
    };
    if (parsed.tvIsStartupMonitor === true) out.tvIsStartupMonitor = true;
    if (parsed.standbyOnExit === true) out.standbyOnExit = true;
    if (parsed.keepOtherMonitors === true) out.keepOtherMonitors = true;
    if (parsed.cecPowerOn === false) out.cecPowerOn = false; // default true, only turning it off is stored
    if (Number.isInteger(parsed.cecTarget) && parsed.cecTarget >= 1 && parsed.cecTarget <= 15) {
        out.cecTarget = parsed.cecTarget;
    }
    return out;
}

// The "startup profile" (machine-specific, the `display` key of `config.json`): which monitor is the only one left on and which is the
// default audio device when the launcher starts. Missing key/field -> that dimension is left alone.
function readDisplayConfig() {
    return normalizeDisplayConfig(config.get('display', null));
}

function writeDisplayConfig(patch) {
    // Renormalize so a flag set back to its default (e.g. keepOtherMonitors:false, cecPowerOn:true) does NOT stay in the file —
    // `normalizeConfig` only keeps the non-default TV keys, the nulls (missing monitor/sink/desktop) are dropped below.
    const next = normalizeDisplayConfig({ ...readDisplayConfig(), ...patch });
    for (const k of Object.keys(next)) {
        if (next[k] == null) delete next[k];
    }
    config.set('display', next);
    return next;
}

// The connected outputs (`[{ name, width, height, active, priority, label }]`); the label is the connector name + the current
// resolution (e.g. "DP-3 — 2560×1080").
async function listMonitors() {
    return backend().listMonitors();
}

// The screen geometry of an active output (`{ x, y, width, height }`) — for moving the window on GNOME/X11 (`moveLauncherToOutput`).
// The KDE backend answers `null`: there the move goes through the KWin script (lib/window/window-to-output.js).
async function outputGeometry(name) {
    return backend().outputGeometry(name);
}

// Pure: the plan of the startup monitor — the chosen one is the primary, without `keepOthers` every other connected output turns off.
/** @returns {LayoutPlan} */
function startupPlan(name, monitors, keepOthers) {
    return {
        order: [name],
        disable: keepOthers ? [] : monitors.filter((m) => m.name !== name).map((m) => m.name),
    };
}

// The chosen monitor becomes priority 1 and — unless `opts.keepOthers` is true — every other connected output is disabled. Guard: if the
// saved monitor is NOT connected right now, nothing is touched (we do not black out every screen). `log` is optional. `opts.monitors` is
// an already queried `listMonitors()` result (`applyStartupOutputs` queries once, not twice in a row) — queried here if missing.
async function applyStartupMonitor(name, log, opts = {}) {
    if (!name) return;
    const emit = toLogger(log);
    const monitors = opts.monitors || await listMonitors();
    const target = monitors.find((m) => m.name === name);
    if (!target) {
        emit(`Startup monitor (${name}) is not connected - outputs unchanged`);
        return;
    }
    await backend().applyLayout(startupPlan(name, monitors, !!opts.keepOthers));
}

// The current default sink (`pactl get-default-sink`), or null on an error (logged).
async function readDefaultSink(emit) {
    try {
        const { stdout } = await execFileAsync('pactl', ['get-default-sink'], PACTL_OPTS);
        return stdout.trim() || null;
    } catch (err) {
        logError(emit, 'captureDesktopSnapshot: pactl get-default-sink', err);
        return null;
    }
}

// The only active monitor is the startup monitor: a restart in TV mode (the desktop profile names other monitors → kept as it is), or
// "desktop mode", where the startup monitor IS the desktop's only monitor → the monitors are right, only the sink is refreshed — unless
// the default is the startup sink (already applied by an earlier start of this session).
async function refreshDesktopModeSink(cfg, emit, defaultSink) {
    const desktop = cfg.desktop;
    if (!desktop || desktop.monitors.length !== 1 || desktop.monitors[0] !== cfg.monitor) {
        emit('Desktop snapshot skipped: the only active monitor is the startup monitor (restarted in TV mode)');
        return;
    }
    const sink = await defaultSink(emit);
    if (!sink || sink === cfg.sink || sink === desktop.sink) return;
    writeDisplayConfig({ desktop: { ...desktop, sink } });
    emit(`Desktop profile sink recorded: ${sink} (the startup monitor is the desktop's only monitor)`);
}

// On every start (= every TV-mode entry) saves the CURRENT (desktop) state BEFORE `applyStartupOutputs()` switches to the TV profile,
// so the restore on exit always returns to the state before THIS. Never overwrites a profile pinned by hand (`desktop.pinned === true`);
// with the startup monitor as the only active one see `refreshDesktopModeSink`. `log` is optional; `opts.monitors` = an already
// queried `listMonitors()` result, `opts.defaultSink` (tests). Background: docs/dev/output-tv.md#leaving-tv-mode
async function captureDesktopSnapshot(log, opts = {}) {
    const cfg = readDisplayConfig();
    if (cfg.desktop && cfg.desktop.pinned) return;
    const emit = toLogger(log);
    const defaultSink = opts.defaultSink || readDefaultSink;
    try {
        const monitors = opts.monitors || await listMonitors();
        const active = monitors.filter((m) => m.active);
        if (!active.length) return;
        if (cfg.monitor && active.length === 1 && active[0].name === cfg.monitor) {
            await refreshDesktopModeSink(cfg, emit, defaultSink);
            return;
        }
        const ordered = [...active].sort((a, b) => {
            const pa = a.priority > 0 ? a.priority : Infinity;
            const pb = b.priority > 0 ? b.priority : Infinity;
            return pa - pb;
        });
        // The sink defaults to the previously saved value — a transient `pactl` error must not delete (overwrite with null) the last known
        // good sink.
        const sink = (await defaultSink(emit)) || (cfg.desktop ? cfg.desktop.sink : null);
        const desktop = {
            monitors: ordered.map((m) => m.name),
            sink,
            disableOthers: cfg.desktop ? cfg.desktop.disableOthers : true,
        };
        writeDisplayConfig({ desktop });
        emit(`Desktop profile recorded: monitors=${desktop.monitors.join(',')} sink=${sink || '(none)'}`);
    } catch (err) {
        emit(`Desktop snapshot error: ${err.message}`);
    }
}

// Monitor restore on exit, based on `desktop.monitors` of the `display` config key (ordered connector list, first = priority 1); with
// `desktop.disableOthers` (default true) a connected output not on the list (typically the TV) turns off. `log` is optional.
// If there is no `desktop` profile (`captureDesktopSnapshot()` never ran in desktop mode), the monitor step is skipped — no
// connector names are hard-coded. A monitor that the launcher itself disabled can flap its hotplug line (the ultrawide: gone for
// ~1 s every ~5 s), so "none of the saved monitors is connected" is RE-CHECKED for a few seconds before giving up (2026-11-02: the
// first TV-mode exit hit the disconnected second and left the desktop on the TV).
// `opts` (tests): `list`/`apply`/`sleep`/`tries`/`intervalMs`.
async function restoreMonitors(log, opts = {}) {
    const emit = toLogger(log);
    const { desktop } = readDisplayConfig();
    const wanted = desktop && desktop.monitors.length ? desktop.monitors : null;
    if (!wanted) {
        emit('No desktop output profile in config.json — monitor restore skipped (start once in desktop mode to take the snapshot).');
        return;
    }
    const {
        list = listMonitors, apply = (plan) => backend().applyLayout(plan),
        sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        tries = MONITOR_RESTORE_RETRY_TRIES, intervalMs = MONITOR_RESTORE_RETRY_MS,
    } = opts;

    let lastErr = null;
    let monitors = [];
    for (let attempt = 0; attempt < tries; attempt++) {
        if (attempt > 0) await sleep(intervalMs);
        try {
            monitors = await list(); // only the connected ones
            lastErr = null;
        } catch (err) {
            lastErr = err;
            continue;
        }
        const present = wanted.filter((name) => monitors.some((m) => m.name === name));
        if (!present.length) continue;
        try {
            await apply({
                order: present,
                disable: desktop.disableOthers ? monitors.filter((m) => !wanted.includes(m.name)).map((m) => m.name) : [],
            });
            if (attempt > 0) emit(`Desktop profile restored after ${attempt + 1} attempt(s)`);
            return;
        } catch (err) {
            lastErr = err; // e.g. the output dropped between the query and the switch — try again
        }
    }
    if (lastErr) throw lastErr;
    emit(`Desktop profile: none of the saved monitors (${wanted.join(', ')}) is connected after ${tries} check(s) `
        + `(connected now: ${monitors.map((m) => m.name).join(', ') || 'none'}) - outputs unchanged`);
}

// Pure: the plan to restore an earlier active-monitor layout — the order of `names` is the priority (the first is the primary), a
// connected output not on the list is disabled. None of the names is connected → `null` (do not black out everything). When the "Keep?"
// countdown expires (lib/output/monitor-switch.js), this brings back the previous, provably visible picture.
/** @returns {LayoutPlan|null} */
function activeLayoutPlan(names, monitors) {
    const connected = new Set(monitors.map((m) => m.name));
    const present = names.filter((n) => connected.has(n));
    if (!present.length) return null;
    return { order: present, disable: monitors.filter((m) => !present.includes(m.name)).map((m) => m.name) };
}

// Restores the `names` active layout (see `activeLayoutPlan`). `log` is optional.
async function restoreActiveMonitors(names, log) {
    const plan = activeLayoutPlan(names, await listMonitors());
    if (!plan) {
        toLogger(log)('Previous monitor layout: none of the monitors is connected - outputs unchanged');
        return false;
    }
    await backend().applyLayout(plan);
    return true;
}

module.exports = {
    parseDesktopProfile, normalizeDisplayConfig, readDisplayConfig, writeDisplayConfig,
    listMonitors, outputGeometry, startupPlan, applyStartupMonitor, captureDesktopSnapshot,
    restoreMonitors, activeLayoutPlan, restoreActiveMonitors,
};
