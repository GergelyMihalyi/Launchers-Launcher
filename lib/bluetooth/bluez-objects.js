// @ts-check
'use strict';

// Every BlueZ device (address, name, icon, paired / connected, modalias, battery) from ONE `busctl --json=short call org.bluez /
// …ObjectManager GetManagedObjects` on the system bus — the cheap path of the periodic controller-battery poll, instead of one
// `bluetoothctl info` per paired device. The parser is pure and never throws (junk / another shape parses to nothing); `listBluezDevices`
// is the thin `busctl` call, which THROWS on any failure (no busctl, BlueZ not on the bus, an output with no BlueZ object in it) so the
// caller can fall back to `bluetoothctl`.
// Background: docs/dev/devices.md#controller-identification-and-battery

const { execFileAsync, EXEC_TIMEOUT_MS } = require('../exec.js');
const { checkParsed } = require('../host-deps/format-drift.js');

const DEVICE_IFACE = 'org.bluez.Device1';
const BATTERY_IFACE = 'org.bluez.Battery1';
const BUSCTL_ARGS = ['--json=short', 'call', 'org.bluez', '/', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects'];
// busctl formats with the C locale like the other D-Bus parsers (lib/output/displays-gnome.js); the system bus needs no session env.
const BUSCTL_ENV = { ...process.env, LC_ALL: 'C' };
const MAC_RE = /^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/i;
// busctl's answer when BlueZ is not on the system bus at all — a PC without a Bluetooth adapter (`bluetooth.service` has
// `ConditionPathIsDirectory=/sys/class/bluetooth`), BlueZ not installed: no devices. The `bluetoothctl` fallback would only wait for the
// daemon until its timeout (8 s on every 30 s battery poll).
const BLUEZ_ABSENT_RE = /org\.bluez was not provided|ServiceUnknown|NameHasNoOwner|Failed to activate service 'org\.bluez'/;

/**
 * @typedef {{ mac: string, name: string|null, icon: string|null, paired: boolean, connected: boolean,
 *   modalias: string|null, battery: number|null }} BluezDevice
 */

// `a{sv}` in busctl's JSON: `{ key: { type, data } }`.
const prop = (props, key) => (props && props[key] && typeof props[key] === 'object' && 'data' in props[key] ? props[key].data : undefined);
/** @param {unknown} v */
const strOrNull = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * Pure: the parsed JSON of `busctl --json=short call … GetManagedObjects` → the BlueZ objects (`objectCount`: object paths with an
 * `org.bluez.*` interface — at least `/org/bluez` on any running BlueZ, so 0 means the format changed) + every `Device1` in BlueZ's order,
 * one per MAC (a second adapter's copy of the same device is dropped). `battery` is the `Battery1.Percentage` (a GATT battery service or
 * a BlueZ battery provider), whatever the connection state. Never throws: an unexpected structure / a malformed entry is skipped.
 * @returns {{ objectCount: number, devices: BluezDevice[] }}
 */
function parseBluezObjects(json) {
    const objects = json && Array.isArray(json.data) ? json.data[0] : null;
    if (!objects || typeof objects !== 'object' || Array.isArray(objects)) return { objectCount: 0, devices: [] };
    let objectCount = 0;
    /** @type {BluezDevice[]} */
    const devices = [];
    const seen = new Set();
    for (const ifaces of Object.values(objects)) {
        if (!ifaces || typeof ifaces !== 'object') continue;
        if (Object.keys(ifaces).some((i) => i.startsWith('org.bluez.'))) objectCount++;
        const dev = ifaces[DEVICE_IFACE];
        const mac = strOrNull(prop(dev, 'Address'));
        if (!mac || !MAC_RE.test(mac) || seen.has(mac.toUpperCase())) continue;
        seen.add(mac.toUpperCase());
        const pct = prop(ifaces[BATTERY_IFACE], 'Percentage');
        devices.push({
            mac,
            name: strOrNull(prop(dev, 'Name')),
            icon: strOrNull(prop(dev, 'Icon')),
            paired: prop(dev, 'Paired') === true,
            connected: prop(dev, 'Connected') === true,
            modalias: strOrNull(prop(dev, 'Modalias')),
            battery: Number.isInteger(pct) && pct >= 0 && pct <= 100 ? pct : null,
        });
    }
    return { objectCount, devices };
}

/** Pure: busctl's raw stdout → `parseBluezObjects`; output that is not JSON parses to nothing. @param {string} stdout */
function parseBluezOutput(stdout) {
    let json = null;
    try {
        json = JSON.parse(stdout);
    } catch {
        json = null;
    }
    return parseBluezObjects(json);
}

/**
 * Every BlueZ device in one `busctl` call; BlueZ not on the bus → none (`[]`). Throws when busctl is missing / fails otherwise (no
 * system bus) or its output does not parse — the format alarm (`checkParsed`) then fires once, and the caller falls back to `bluetoothctl`.
 * @param {typeof execFileAsync} [run] overridable for tests
 * @returns {Promise<BluezDevice[]>}
 */
async function listBluezDevices(run = execFileAsync) {
    let stdout;
    try {
        ({ stdout } = await run('busctl', BUSCTL_ARGS, { env: BUSCTL_ENV, timeout: EXEC_TIMEOUT_MS }));
    } catch (err) {
        if (BLUEZ_ABSENT_RE.test(String((err && /** @type {any} */ (err).stderr) || ''))) return [];
        throw err;
    }
    const parsed = parseBluezOutput(stdout);
    checkParsed('bluez-objects', stdout, parsed.objectCount);
    if (!parsed.objectCount) throw new Error('unexpected busctl GetManagedObjects output');
    return parsed.devices;
}

module.exports = { parseBluezObjects, parseBluezOutput, listBluezDevices, BUSCTL_ARGS };
