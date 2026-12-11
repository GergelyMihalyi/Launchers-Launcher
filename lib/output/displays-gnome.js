// @ts-check
'use strict';

// GNOME (Mutter) monitor backend (called by the dispatcher in `displays.js`; KDE counterpart: ./displays-kde.js, shared interface:
// `listMonitors()` + `applyLayout(plan)`): the `busctl --json=short` calls of Mutter's `org.gnome.Mutter.DisplayConfig` D-Bus interface
// (the GVariant text is not parsed) — the state parsing and the config building are pure, in ./mutter-config.js. A stale serial → 1 retry.
// Background: docs/dev/output-tv.md#monitor-backends

const { execFileAsync, SESSION_ENV, EXEC_TIMEOUT_MS } = require('../exec.js');
const { checkParsed } = require('../host-deps/format-drift.js');
const {
    parseMutterState, mutterMonitorList, buildMutterConfig, applyConfigArgs, outputGeometryFromState,
} = require('./mutter-config.js');

/** @typedef {import('./mutter-config.js').MutterState} MutterState */

const DEST = 'org.gnome.Mutter.DisplayConfig';
const OBJECT_PATH = '/org/gnome/Mutter/DisplayConfig';
const IFACE = 'org.gnome.Mutter.DisplayConfig';

// busctl reads doubles with `strtod` — in a Hungarian locale `1.25` is not a number.
const BUSCTL_ENV = { ...SESSION_ENV, LC_ALL: 'C' };

const busctl = (args) => execFileAsync('busctl', ['--user', ...args], { env: BUSCTL_ENV, timeout: EXEC_TIMEOUT_MS });

/** @returns {Promise<MutterState>} */
async function getState() {
    const { stdout } = await busctl(['--json=short', 'call', DEST, OBJECT_PATH, IFACE, 'GetCurrentState']);
    const state = parseMutterState(JSON.parse(stdout)); // throws on an unexpected structure (visible at the caller)
    checkParsed('mutter-state', stdout, state.monitors.length);
    return state;
}

async function listMonitors() {
    return mutterMonitorList(await getState());
}

/** @param {string} name */
async function outputGeometry(name) {
    return outputGeometryFromState(await getState(), name);
}

// Stale serial (hotplug between the query and the apply) → Mutter answers `Access denied`.
const STALE_RE = /Access denied|stale/i;

/** @param {import('./displays.js').LayoutPlan} plan @param {{ method?: number }} [opts] */
async function applyLayout(plan, opts = {}) {
    for (let attempt = 0; ; attempt++) {
        const state = await getState();
        const logical = buildMutterConfig(state, plan);
        if (!logical) return;
        try {
            await busctl(['call', DEST, OBJECT_PATH, IFACE, 'ApplyMonitorsConfig', ...applyConfigArgs(state, logical, opts.method)]);
            return;
        } catch (err) {
            const text = String((err && (err.stderr || err.message)) || '');
            if (attempt === 0 && STALE_RE.test(text)) continue;
            throw err;
        }
    }
}

module.exports = { listMonitors, outputGeometry, applyLayout };
