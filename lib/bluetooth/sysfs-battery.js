// @ts-check
'use strict';

// The battery % of a Bluetooth device from the kernel's `power_supply` class — what UPower itself reads — for a pad whose battery BlueZ
// does not know (the DualSense / DualShock over BT: `hid-playstation` registers `ps-controller-battery-<mac>`, no GATT battery service).
// Replaces a whole `upower -d` dump per poll with a directory listing + one small sysfs read. Background:
// docs/dev/devices.md#controller-identification-and-battery

const fsp = require('fs/promises');
const path = require('path');
const { readText } = require('../fs-read.js');

const POWER_SUPPLY_ROOT = '/sys/class/power_supply';

/** The `HID_UNIQ=` value (a BT HID device's MAC) of a supply's `device/uevent`, lowercased, or null. @param {string|null} uevent */
function hidUniq(uevent) {
    const m = String(uevent || '').match(/^HID_UNIQ=(.+)$/m);
    return m ? m[1].trim().toLowerCase() : null;
}

/**
 * Pure: does a power supply belong to the device with this MAC? The kernel HID drivers put the MAC into the supply's name
 * (`ps-controller-battery-<mac>`, `sony_controller_battery_<mac>`, `nintendo_switch_controller_battery_<mac>`, the generic
 * `hid-<mac>-battery`), lowercase with colons; a driver that does not is still matched by its HID device's `HID_UNIQ` (never `HID_PHYS`:
 * that is the host adapter's address).
 * @param {string} name the supply's directory name
 * @param {string|null} uevent its `device/uevent` (null = not read)
 * @param {string} mac
 */
function supplyMatchesMac(name, uevent, mac) {
    const want = String(mac || '').toLowerCase();
    if (!/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(want)) return false;
    return String(name).toLowerCase().includes(want) || hidUniq(uevent) === want;
}

/** Pure: a `capacity` file → 0..100, otherwise null. @param {string|null} text */
function parseCapacity(text) {
    const m = String(text == null ? '' : text).trim().match(/^\d+$/);
    const n = m ? parseInt(m[0], 10) : NaN;
    return n >= 0 && n <= 100 ? n : null;
}

/**
 * The supply battery of each MAC: a Map `mac → { capacity }` with an entry for every MAC that HAS a supply (`capacity: null` = the supply
 * reports no number, e.g. only `capacity_level` — the caller may ask UPower then). `null` when the class directory is unreadable (no
 * sysfs, a sandbox) — the caller cannot tell "no battery" from "unknown" then.
 * @param {string[]} macs
 * @param {string} [root]
 * @returns {Promise<Map<string, { capacity: number|null }>|null>}
 */
async function readSupplyBatteries(macs, root = POWER_SUPPLY_ROOT) {
    let names;
    try {
        names = await fsp.readdir(root);
    } catch {
        return null;
    }
    /** @type {Map<string, string|null>} */
    const uevents = new Map(); // read lazily, once per call, only when a MAC is not in any supply name
    const ueventOf = async (n) => {
        if (!uevents.has(n)) uevents.set(n, await readText(path.join(root, n, 'device', 'uevent')));
        return uevents.get(n);
    };
    const out = new Map();
    for (const mac of macs) {
        let name = names.find((n) => supplyMatchesMac(n, null, mac));
        for (let i = 0; !name && i < names.length; i++) {
            if (supplyMatchesMac(names[i], await ueventOf(names[i]), mac)) name = names[i];
        }
        if (name) out.set(mac, { capacity: parseCapacity(await readText(path.join(root, name, 'capacity'))) });
    }
    return out;
}

module.exports = { readSupplyBatteries, supplyMatchesMac, parseCapacity, POWER_SUPPLY_ROOT };
