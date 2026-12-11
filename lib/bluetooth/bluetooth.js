// @ts-check
'use strict';

// Bluetooth device handling — headphones AND controllers through one shared, `kind`-based mechanism. The device list comes from one
// BlueZ `GetManagedObjects` call (`bluez-objects.js`; `bluetoothctl` is its fallback), actions and pairing go through `bluetoothctl`. No
// `BrowserWindow` reference; `performBtAction`/`performBtPair` RETURN the fresh device list (payload), the caller sends it with
// `sendToRenderer` — the module does not know IPC.

const { classifyController } = require('../../shared/controller-id.js'); // shared with the renderer
const { parsePairedMacs, btInfoField, parseBattery, parseUpowerBattery } = require('./bt-info-parse.js');
const { checkParsed } = require('../host-deps/format-drift.js');
const { execFileAsync, EXEC_TIMEOUT_MS, BT_TIMEOUT_OPTS, toLogger } = require('../exec.js');
const { BT_SCAN_GRACE_MS } = require('../timings.js');
const { startPairSession } = require('./bt-pair-session.js');
const { listBluezDevices } = require('./bluez-objects.js');
const { readSupplyBatteries } = require('./sysfs-battery.js');

// Device discovery + pairing started from the UI. `--timeout N scan on` runs for N s and then exits by itself; pairing is
// `pair` (in a session with its own agent, so PIN / passkey devices work too — bt-pair-session.js) + `trust` + `connect`.
const BT_SCAN_SECONDS = 10;

// Which `Icon:` values belong to a `kind` — ONE set for the discovery and the paired list: BlueZ derives the Icon from the Class of
// Device / Appearance, and pairing does not change it (a speaker offered by the search used to pair, then never show in the list).
// Reliably `input-gaming` for a controller; headphones are `audio-headset` / `audio-headphones`, a speaker `audio-card` (BlueZ's
// "other audio device").
const DISCOVER_ICONS = {
    headset: ['audio-headset', 'audio-headphones', 'audio-card'],
    controller: ['input-gaming'],
};

// Pure helper (tests): does a discovered device blob match the `kind` + is it not paired yet. `paired` = Set of paired MACs.
function isDiscoverCandidate(kind, mac, info, paired) {
    if (!info || (paired && paired.has(mac))) return false;
    if (btInfoField(info, 'Paired') === 'yes') return false;
    const wanted = Object.hasOwn(DISCOVER_ICONS, kind) ? DISCOVER_ICONS[kind] : undefined;
    return !!wanted && wanted.includes(btInfoField(info, 'Icon'));
}

// `bluetoothctl` without a usable adapter (none, powered down, `bluetooth.service` restarting) prints only this line: a legitimately
// empty device list, not a changed output format, so it raises no "[format]" warning.
const NO_ADAPTER_RE = /^No default controller available\s*$/m;
/** @param {string} text */
const isNoAdapterOutput = (text) => NO_ADAPTER_RE.test(text);

// Every paired BT device + its `bluetoothctl info <mac>` output. The `Icon:` field reliably tells the types apart: `audio-headset` is
// headphones, `input-gaming` a controller, etc. - filter only on this, never on the name/Class.
async function listPairedDevices() {
    const { stdout } = await execFileAsync('bluetoothctl', ['devices', 'Paired'], { timeout: EXEC_TIMEOUT_MS });
    const macs = parsePairedMacs(stdout);
    checkParsed('bluetoothctl-paired', stdout, macs.length, { emptyIsNormal: isNoAdapterOutput });
    const infos = await Promise.all(macs.map((mac) =>
        execFileAsync('bluetoothctl', ['info', mac], { timeout: EXEC_TIMEOUT_MS }).catch(() => null)
    ));
    return macs
        .map((mac, i) => ({ mac, info: infos[i] ? infos[i].stdout : null }))
        .filter((d) => d.info);
}

// Controller type detection lives in `controller-id.js` (shared with the renderer) — here we give it a text blob from the Modalias +
// Name fields of `bluetoothctl info`.
function detectControllerType(name, info) {
    return classifyController((btInfoField(info, 'Modalias') || '') + ' ' + (name || ''));
}

// Full `upower -d` dump - for the `parseUpowerBattery()` fallback. Best effort (no upower / timeout -> null, the caller uses the
// bluetoothctl battery / shows nothing).
async function upowerDump() {
    try {
        const { stdout } = await execFileAsync('upower', ['-d'], { timeout: EXEC_TIMEOUT_MS });
        return stdout;
    } catch (_) {
        return null;
    }
}

/**
 * @typedef {{ mac: string, name: string, connected: boolean, type?: string, battery?: number|null }} BtDeviceEntry
 */

// One list entry from a BlueZ device (busctl) — exactly the shape `entryFromInfo` builds from `bluetoothctl info`.
/** @param {string} kind @param {import('./bluez-objects.js').BluezDevice} d @returns {BtDeviceEntry} */
function entryFromBluez(kind, d) {
    const name = d.name || d.mac;
    /** @type {BtDeviceEntry} */
    const entry = { mac: d.mac, name, connected: d.connected };
    if (kind === 'controller') {
        entry.type = classifyController((d.modalias || '') + ' ' + name);
        entry.battery = d.connected ? d.battery : null;
    }
    return entry;
}

/** @param {string} kind @param {string} mac @param {string} info @returns {BtDeviceEntry} */
function entryFromInfo(kind, mac, info) {
    const name = btInfoField(info, 'Name') || mac;
    const connected = btInfoField(info, 'Connected') === 'yes';
    /** @type {BtDeviceEntry} */
    const entry = { mac, name, connected };
    if (kind === 'controller') {
        entry.type = detectControllerType(name, info);
        entry.battery = connected ? parseBattery(info) : null;
    }
    return entry;
}

// Battery for the connected controllers BlueZ has none for (typically the DualSense / DualShock — no GATT Battery Service over BT): the
// kernel's power_supply first (sysfs-battery.js — what UPower itself reads), one `upower -d` only when sysfs cannot answer (a supply
// without a `capacity` number, or no readable sysfs). A pad without any supply has no battery UPower could know either → no call.
/**
 * @param {BtDeviceEntry[]} entries (mutated)
 * @param {typeof readSupplyBatteries} supplies
 * @param {typeof upowerDump} upower
 */
async function fillBatteryGaps(entries, supplies, upower) {
    const gaps = entries.filter((e) => e.connected && e.battery == null);
    if (!gaps.length) return;
    const found = await supplies(gaps.map((e) => e.mac)).catch(() => null);
    for (const e of gaps) {
        const s = found && found.get(e.mac);
        if (s && s.capacity != null) e.battery = s.capacity;
    }
    const askUpower = gaps.filter((e) => e.battery == null && (!found || found.has(e.mac)));
    if (!askUpower.length) return;
    const dump = await upower();
    if (dump) for (const e of askUpower) e.battery = parseUpowerBattery(dump, e.mac);
}

/**
 * The paired devices of a `kind` (`[{ mac, name, connected, type?, battery? }]`, BlueZ's order). Polled by the renderer (the controller
 * battery, every 30 s), so the cheap path: ONE `busctl` call for every device; if that fails or does not parse, the old `bluetoothctl
 * devices Paired` + one `info` per device — never an empty list because of the faster path.
 * @param {string} kind
 * @param {{ bluez?: typeof listBluezDevices, bluetoothctl?: typeof listPairedDevices, supplies?: typeof readSupplyBatteries,
 *   upower?: typeof upowerDump }} [deps] overridable for tests
 * @returns {Promise<BtDeviceEntry[]>}
 */
async function listBluetoothDevices(kind, deps = {}) {
    const { bluez = listBluezDevices, bluetoothctl = listPairedDevices, supplies = readSupplyBatteries, upower = upowerDump } = deps;
    // the headphone and controller subviews use the same, by `kind` (the filter goes on the `Icon:` field)
    const wanted = Object.hasOwn(DISCOVER_ICONS, kind) ? DISCOVER_ICONS[kind] : undefined;
    if (!wanted) return [];
    let result;
    try {
        result = (await bluez()).filter((d) => d.paired && wanted.includes(d.icon || '')).map((d) => entryFromBluez(kind, d));
    } catch {
        result = (await bluetoothctl())
            .filter(({ info }) => wanted.includes(btInfoField(info, 'Icon') || ''))
            .map(({ mac, info }) => entryFromInfo(kind, mac, info));
    }
    if (kind === 'controller') await fillBatteryGaps(result, supplies, upower);
    return result;
}

// Connect / disconnect / remove (forget) + the fresh device list packed together - the caller sends it as `bt-device-changed`. `log` is optional.
async function performBtAction(kind, action, mac, log) {
    const emit = toLogger(log);
    let success = true;
    try {
        await execFileAsync('bluetoothctl', [action, mac], BT_TIMEOUT_OPTS);
    } catch (err) {
        success = false;
        emit(`BT ${action} error (${mac}): ${err.message}`);
    }
    const devices = await listBluetoothDevices(kind).catch(() => []);
    const device = devices.find((d) => d.mac === mac);
    return { kind, success, action, mac, name: device ? device.name : mac, devices };
}

// The not-yet-paired devices of `kind` among every device BlueZ knows, from `bluetoothctl devices` + one `info` per device — the
// fallback of the discovery when the one-call BlueZ list fails.
/** @param {string} kind @param {(msg: string) => void} emit */
async function discoverViaBluetoothctl(kind, emit) {
    const paired = new Set((await listPairedDevices().catch(() => [])).map((d) => d.mac));
    let macs = [];
    try {
        const { stdout } = await execFileAsync('bluetoothctl', ['devices'], { timeout: EXEC_TIMEOUT_MS });
        macs = parsePairedMacs(stdout); // the same "Device <mac> <name>" line format
    } catch (err) {
        emit(`BT devices error: ${err.message}`);
    }
    const infos = await Promise.all(macs.map((mac) =>
        execFileAsync('bluetoothctl', ['info', mac], { timeout: EXEC_TIMEOUT_MS }).catch(() => null)));
    const out = [];
    macs.forEach((mac, i) => {
        const info = infos[i] ? infos[i].stdout : null;
        if (!isDiscoverCandidate(kind, mac, info, paired)) return;
        out.push({ mac, name: btInfoField(info, 'Name') || mac, icon: btInfoField(info, 'Icon') });
    });
    return out;
}

// Device discovery started from the UI: `bluetoothctl --timeout N scan on` (exits by itself after N s), then among all known devices the
// NOT yet paired ones whose Icon matches `kind` — ONE BlueZ `GetManagedObjects` call (a scan finds every phone / TV around, an `info`
// each cost a spawn), `bluetoothctl` if that fails. Best effort — error → empty list, does not throw.
/** @param {string} kind @param {any} [log] @param {{ bluez?: typeof listBluezDevices, scan?: boolean }} [deps] tests */
async function discoverDevices(kind, log, { bluez = listBluezDevices, scan = true } = {}) {
    const emit = toLogger(log);
    if (!Object.hasOwn(DISCOVER_ICONS, kind) || !DISCOVER_ICONS[kind]) return [];
    if (scan) {
        try {
            await execFileAsync('bluetoothctl', ['--timeout', String(BT_SCAN_SECONDS), 'scan', 'on'],
                { timeout: BT_SCAN_SECONDS * 1000 + BT_SCAN_GRACE_MS });
        } catch (err) {
            emit(`BT scan error: ${err.message}`);
        }
    }
    try {
        return (await bluez()).filter((d) => !d.paired && DISCOVER_ICONS[kind].includes(d.icon || ''))
            .map((d) => ({ mac: d.mac, name: d.name || d.mac, icon: d.icon }));
    } catch {
        return discoverViaBluetoothctl(kind, emit);
    }
}

// Pairing from the UI: `pair` → `trust` → `connect` (a `trust` error is not fatal). The pairing runs in a `bluetoothctl` session with its
// own agent: a PIN / passkey / code-comparison question goes to `onRequest`, the live session to `onSession` (the IPC layer routes the
// user's answer to its `respond`). `startSession` is overridable for tests.
/**
 * @param {string} kind
 * @param {string} mac
 * @param {any} [log]
 * @param {{ onRequest?: (req: import('./bt-pair-session.js').PairRequest) => void,
 *   onSession?: (s: import('./bt-pair-session.js').PairSession) => void, startSession?: typeof startPairSession }} [opts]
 */
async function performBtPair(kind, mac, log, { onRequest, onSession, startSession = startPairSession } = {}) {
    const emit = toLogger(log);
    let success = true;
    let stage = 'pair';
    let error = null;
    try {
        const session = startSession(mac, { onRequest, log: emit });
        if (onSession) onSession(session);
        const res = await session.done;
        if (!res.ok) { error = res.error || 'pairing failed'; throw new Error(error); }
        stage = 'trust';
        await execFileAsync('bluetoothctl', ['trust', mac], BT_TIMEOUT_OPTS).catch(() => {});
        stage = 'connect';
        await execFileAsync('bluetoothctl', ['connect', mac], BT_TIMEOUT_OPTS);
    } catch (err) {
        success = false;
        emit(`BT pair (${stage}) error (${mac}): ${err.message}`);
    }
    const devices = await listBluetoothDevices(kind).catch(() => []);
    const device = devices.find((d) => d.mac === mac);
    // `canceled` (the user declined / left) is told apart in the toast from a real failure
    return { kind, success, action: 'pair', mac, name: device ? device.name : mac, devices, canceled: error === 'canceled' };
}

// Disconnects every connected gamepad (Icon: input-gaming, Connected: yes). A USB-wired controller is not affected; physically turning
// it off is not possible over BT.
async function disconnectGamepads() {
    const controllers = await listBluetoothDevices('controller');
    const targets = controllers.filter((c) => c.connected);
    await Promise.allSettled(targets.map((c) =>
        execFileAsync('bluetoothctl', ['disconnect', c.mac], BT_TIMEOUT_OPTS)
    ));
    return targets.map((c) => c.mac);
}

module.exports = {
    listPairedDevices, listBluetoothDevices, detectControllerType, performBtAction, disconnectGamepads,
    discoverDevices, performBtPair, isDiscoverCandidate, DISCOVER_ICONS, isNoAdapterOutput,
};
