// @ts-check
'use strict';

// CEC control: the TV "remote button" messages (volume/mute), the TV's power (on at startup, standby on exit, the state it reports). `cec-ctl`/
// `cec-toolbox` can be called without sudo (`video` group, `/dev/cec0`). Most DESKTOP GPUs have NO CEC — then `cecAvailable()` is false.
// Background: docs/dev/output-tv.md#cec

const fs = require('fs');
const { execFileAsync, EXEC_TIMEOUT_MS } = require('../exec.js');
const { checkParsed } = require('../host-deps/format-drift.js');

// The OSD name the launcher's own `cec-ctl` calls claim the adapter with — the same as `cec-toolbox`'s, so the TV's source list does not
// flip between the two.
const CEC_OSD_NAME = 'PC';
// `--playback -o <name>`: claims a logical address first. A raw `cec-ctl` on an UNCONFIGURED adapter only prints "Adapter is
// unconfigured" — with exit code 0 — and sends nothing (a DP CEC-tunnel adapter re-registers, unconfigured, whenever the TV's link comes
// back: docs/dev/output-tv.md#cec).
const CONFIGURE_ARGS = ['--playback', '-o', CEC_OSD_NAME];

// Decides from a `/dev` entry list whether there is a CEC device node (cec0 / cec1 / …). Pure.
function hasCecDevice(devEntries) {
    return Array.isArray(devEntries) && devEntries.some((n) => /^cec[0-9]+$/.test(n));
}

// Is there CEC on this machine at all: a `/dev/cec*` node EXISTS AND `cec-ctl` is on PATH. One-off, cached (the CEC adapter does
// not change at runtime). The caller is best effort — an error (e.g. unreadable `/dev`) = "no CEC".
let cecAvailableCache = null;
async function cecAvailable() {
    if (cecAvailableCache !== null) return cecAvailableCache;
    let node = false;
    try {
        node = hasCecDevice(fs.readdirSync('/dev'));
    } catch (err) {
        node = false;
    }
    let cli = false;
    if (node) {
        try {
            await execFileAsync('which', ['cec-ctl'], { timeout: EXEC_TIMEOUT_MS });
            cli = true;
        } catch (err) {
            cli = false;
        }
    }
    cecAvailableCache = node && cli;
    return cecAvailableCache;
}

// `cec-ctl` (without arguments) prints driver info, including:
//     Adapter Name               : DP-2
// = the display connector the CEC device (the TV) hangs on. This decides whether the startup monitor is the TV (see
// cecAdapterConnector). No match / bad output -> null.
function parseCecAdapter(output) {
    if (typeof output !== 'string') return null;
    const m = output.match(/^\s*Adapter Name\s*:\s*(\S+)/m);
    return m ? m[1] : null;
}

// Which display connector the CEC adapter (the TV) is on. Best effort, error -> null.
async function cecAdapterConnector() {
    try {
        const { stdout } = await execFileAsync('cec-ctl', [], { timeout: EXEC_TIMEOUT_MS });
        return parseCecAdapter(stdout);
    } catch (err) {
        return null;
    }
}

// Powers the TV on over CEC. Primarily via the proven `cec-toolbox on` wrapper (installed on the target machine — unchanged
// behavior); if `cec-toolbox` is NOT on the machine, a raw `cec-ctl --image-view-on` to the `target` logical address (default 0 = TV).
// NEITHER tells whether the TV heard it: `cec-ctl` exits 0 on a not-acknowledged message too — `queryPowerStatus` checks.
async function powerOnTv(target = 0) {
    try {
        await execFileAsync('cec-toolbox', ['on'], { timeout: EXEC_TIMEOUT_MS });
        return;
    } catch (err) {
        // no `cec-toolbox` on PATH (ENOENT) OR it failed -> raw cec-ctl
    }
    await execFileAsync(
        'cec-ctl',
        ['-s', ...CONFIGURE_ARGS, `-t${cecTarget(target)}`, '--image-view-on'],
        { timeout: EXEC_TIMEOUT_MS },
    );
}

const POWER_STATES = new Set(['on', 'standby', 'to-on', 'to-standby']);

// The answer to `--give-device-power-status` in `cec-ctl`'s output:
//     Received from TV (0):
//     REPORT_POWER_STATUS (0x90):
//         pwr-state: on (0x00)
// -> 'on' | 'standby' | 'to-on' | 'to-standby'; no answer (`Tx, Not Acknowledged`, "Adapter is unconfigured") / bad input -> null. Pure.
function parsePowerStatus(output) {
    if (typeof output !== 'string') return null;
    const m = output.match(/^\s*pwr-state:\s*([a-z-]+)/m);
    return m && POWER_STATES.has(m[1]) ? m[1] : null;
}

// The power state the `target` device (default 0 = TV) reports; `null` = no answer (the TV is unreachable — or the adapter is gone)
// or an error. Claims the adapter first (CONFIGURE_ARGS). Never throws.
async function queryPowerStatus(target = 0) {
    try {
        const { stdout } = await execFileAsync(
            'cec-ctl',
            ['-s', ...CONFIGURE_ARGS, `-t${cecTarget(target)}`, '--give-device-power-status'],
            { timeout: EXEC_TIMEOUT_MS },
        );
        const status = parsePowerStatus(stdout);
        // only a received report without a readable state is suspicious — no answer is a normal outcome
        checkParsed('cec-power-status', stdout, status ? 1 : 0, { emptyIsNormal: (t) => !/REPORT_POWER_STATUS/.test(t) });
        return status;
    } catch (err) {
        return null;
    }
}

// TV standby (power off) over CEC — the `display.standbyOnExit` option on TV-mode exit.
async function standbyTv(target = 0) {
    await execFileAsync(
        'cec-ctl',
        ['-s', ...CONFIGURE_ARGS, `-t${cecTarget(target)}`, '--standby'],
        { timeout: EXEC_TIMEOUT_MS },
    );
}

// The CEC logical address clamped to 0..15 (bad config -> 0 = TV).
function cecTarget(v) {
    return Number.isInteger(v) && v >= 0 && v <= 15 ? v : 0;
}

module.exports = {
    hasCecDevice, cecAvailable, parseCecAdapter, cecAdapterConnector,
    powerOnTv, parsePowerStatus, queryPowerStatus, standbyTv, cecTarget, CEC_OSD_NAME,
};
