// @ts-check
'use strict';

// User-given names of paired Bluetooth devices (controllers, headsets): the `btDeviceNames` config key `{ "<MAC>": "<name>" }` laid over
// the name `bluetoothctl` reports. Pure helpers — reading/writing the config is the caller's (lib/ipc/bluetooth-ipc.js). Keyed by MAC, so
// a name survives unpairing and pairing again.

const BT_DEVICE_NAME_MAX = 40;

/** @param {unknown} raw @returns {string} */
function cleanDeviceName(raw) {
    if (typeof raw !== 'string') return '';
    return raw.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, BT_DEVICE_NAME_MAX).trim();
}

/** @param {unknown} mac */
function macKey(mac) {
    return String(mac || '').toUpperCase();
}

/** @param {unknown} names @returns {Record<string, string>} */
function namesMap(names) {
    return names && typeof names === 'object' && !Array.isArray(names) ? /** @type {Record<string, string>} */ (names) : {};
}

/**
 * Device list entries `{ mac, name, … }` → `name` = the user's name when set, `btName` = the device's own name (always),
 * `customName` = whether a user's name is in effect.
 * @template {{ mac: string, name: string }} T
 * @param {T[]} list @param {unknown} names
 * @returns {(T & { btName: string, customName: boolean })[]}
 */
function applyDeviceNames(list, names) {
    const map = namesMap(names);
    return (Array.isArray(list) ? list : []).map((d) => {
        const key = macKey(d.mac);
        const own = Object.hasOwn(map, key) ? cleanDeviceName(map[key]) : '';
        return { ...d, btName: d.name, name: own || d.name, customName: !!own };
    });
}

/**
 * The names map after a rename (a new object). An empty name, or one equal to the device's own name, removes the entry — the device
 * shows its Bluetooth name again.
 * @param {unknown} names @param {string} mac @param {unknown} name @param {string} [btName]
 * @returns {Record<string, string>}
 */
function withDeviceName(names, mac, name, btName) {
    const next = { ...namesMap(names) };
    const key = macKey(mac);
    const clean = cleanDeviceName(name);
    if (!clean || clean === btName) delete next[key];
    else next[key] = clean;
    return next;
}

module.exports = { BT_DEVICE_NAME_MAX, cleanDeviceName, applyDeviceNames, withDeviceName };
