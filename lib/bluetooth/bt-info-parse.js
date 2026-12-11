// @ts-check
'use strict';

// Pure parsers of the `bluetoothctl` text output (a device's info fields and battery, the paired MACs) and of the `upower -d` battery
// fallback; bluetooth.js runs the commands. Background: docs/dev/devices.md

// A field value (trimmed) from `bluetoothctl info <mac>` output, or null.
function btInfoField(info, field) {
    if (!info) return null;
    const m = String(info).match(new RegExp(`${field}:\\s*(.+)`));
    return m ? m[1].trim() : null;
}

// Battery percentage: only a connected device with a working battery service has a `Battery Percentage`
// line; otherwise null (nothing shown).
function parseBattery(info) {
    const raw = btInfoField(info, 'Battery Percentage');
    if (!raw) return null;
    const m = raw.match(/\((\d+)\)/) || raw.match(/(\d+)/);
    return m ? parseInt(m[1], 10) : null;
}

// Battery % of the device with a given MAC from `upower -d` output, or null. Fallback next to
// `parseBattery()`: the **DualSense does NOT expose a GATT Battery Service over BT** (no `Battery Percentage`
// in `bluetoothctl info`), but UPower sees it through the `hid-playstation` kernel driver
// (`ps-controller-battery-<mac>` device). The Xbox controller has a BLE Battery Service, so bluetoothctl
// has it. MAC matching is normalized: non-alphanumerics stripped and lowercased on both sides (the dump
// separates the MAC with `:`, `-` or `o`) - the `serial:` line always contains it.
function parseUpowerBattery(dump, mac) {
    if (!dump || !mac) return null;
    const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
    const target = norm(mac);
    if (target.length < 6) return null;
    for (const block of String(dump).split(/\nDevice:/)) {
        if (!norm(block).includes(target)) continue;
        const m = block.match(/percentage:\s*(\d+)\s*%/i);
        if (m) return parseInt(m[1], 10);
    }
    return null;
}

// The MACs from `bluetoothctl devices Paired` output ("Device AA:BB:.. Name" lines). Only real device lines count: without an adapter
// bluetoothctl prints "No default controller available", which must not parse as a device called "default".
function parsePairedMacs(stdout) {
    return String(stdout).split('\n')
        .map((line) => line.match(/^\s*Device\s+((?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2})(?:\s|$)/))
        .filter(Boolean)
        .map((m) => m[1]);
}

module.exports = { btInfoField, parseBattery, parseUpowerBattery, parsePairedMacs };
