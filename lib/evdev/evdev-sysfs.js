// @ts-check
'use strict';

// The gamepad-class input devices of sysfs (`/sys/class/input/inputN`) with their `/dev/input/eventN` node and BT MAC (the kernel's `uniq`
// field) — what lib/evdev/evdev-pads.js opens. Background: docs/dev/devices.md#which-pad-pressed-the-ps-combo-evdev

const fs = require('fs');
const path = require('path');
const { BTN_GAMEPAD, BTN_MODE, hasKeyBit, normalizeUniq } = require('./evdev-pad-state.js');

/**
 * The gamepad-class input devices (BTN_GAMEPAD AND BTN_MODE in the key capabilities — this drops
 * the DualSense "Motion Sensors"/"Touchpad" sub-devices) + their MACs.
 * @param {string} [sysRoot]
 * @param {string} [devRoot]
 * @returns {{ eventPath: string, mac: string|null, name: string }[]}
 */
function listGamepadInputs(sysRoot = '/sys/class/input', devRoot = '/dev/input') {
    let entries;
    try {
        entries = fs.readdirSync(sysRoot).filter((n) => /^input\d+$/.test(n));
    } catch {
        return [];
    }
    const out = [];
    for (const n of entries) {
        const dir = path.join(sysRoot, n);
        try {
            const caps = fs.readFileSync(path.join(dir, 'capabilities', 'key'), 'utf8');
            if (!hasKeyBit(caps, BTN_GAMEPAD) || !hasKeyBit(caps, BTN_MODE)) continue;
            const ev = fs.readdirSync(dir).find((x) => /^event\d+$/.test(x));
            if (!ev) continue;
            let uniq = '';
            let name = '';
            try { uniq = fs.readFileSync(path.join(dir, 'uniq'), 'utf8'); } catch { /* no uniq */ }
            try { name = fs.readFileSync(path.join(dir, 'name'), 'utf8').trim(); } catch { /* no name */ }
            out.push({ eventPath: path.join(devRoot, ev), mac: normalizeUniq(uniq), name });
        } catch {
            // vanished meanwhile / unreadable — skipped
        }
    }
    return out;
}

module.exports = { listGamepadInputs };
