// A pad Chromium left UNMAPPED (`mapping !== 'standard'`) turned into the W3C standard layout — for the raw layouts we know, one table
// row each. Today one: an Xbox pad over Bluetooth that BlueZ handed to the kernel WITHOUT its vendor / product id (0000:0000, `hid-generic`
// — it happens on some BLE connects; the next connect may come with 045e:0b20). Chromium picks its own mapper by that id, so the pad
// arrives in raw joydev order: X on index 3 (△), the Xbox button on 12 (D-pad ▲), no index 16 — no PS combo works. The row reproduces
// Chromium's own `MapperXboxBluetooth`. Pure; `getPads()` (controller-read.js) runs every pad through it.
// Background: docs/dev/renderer/input.md#pads-chromium-does-not-recognize

import { classifyController } from '../../shared/controller-id.js';

const RELEASED = Object.freeze({ pressed: false, touched: false, value: 0 });
const PRESSED = Object.freeze({ pressed: true, touched: true, value: 1 });

/** @param {number} i raw button index */
const rawButton = (i) => (p) => p.buttons[i] || RELEASED;
/** @param {number} i raw axis index — a trigger: past half way. Its raw resting value is 0 (not −1), so Chromium's `(a + 1) / 2` would hold it pressed. */
const triggerAxis = (i) => (p) => ((Number(p.axes[i]) || 0) > 0.5 ? PRESSED : RELEASED);
/** @param {number} i raw hat axis index — its −1 end */
const hatMinus = (i) => (p) => ((Number(p.axes[i]) || 0) < -0.5 ? PRESSED : RELEASED);
/** @param {number} i raw hat axis index — its +1 end */
const hatPlus = (i) => (p) => ((Number(p.axes[i]) || 0) > 0.5 ? PRESSED : RELEASED);

// `buttons` / `axes`: the standard index → where it comes from in the raw pad (measured with a virtual 0000:0000 "Xbox Wireless Controller"
// in Electron 45: 15 buttons, 8 axes).
export const FALLBACK_PAD_MAPPINGS = [
    {
        id: 'xbox-bt-hid',
        // raw buttons: A0 B1 (C2) X3 Y4 (Z5) LB6 RB7 (TL2 8 TR2 9) View10 Menu11 Xbox12 LS13 RS14 · axes: LX LY RX RY RT LT hatX hatY
        match: (p) => classifyController(p.id) === 'xbox' && p.buttons.length >= 15 && p.axes.length >= 8,
        buttons: [
            rawButton(0), rawButton(1), rawButton(3), rawButton(4), rawButton(6), rawButton(7), triggerAxis(5), triggerAxis(4),
            rawButton(10), rawButton(11), rawButton(13), rawButton(14), hatMinus(7), hatPlus(7), hatMinus(6), hatPlus(6), rawButton(12),
        ],
        axes: [0, 1, 2, 3],
    },
];

/**
 * The pad in the standard layout: a `standard` (or unknown) pad as it is, a known raw layout remapped into a plain object with the
 * fields the readers use (a native Gamepad's fields are prototype getters — a spread would drop them).
 * @param {any} p a Gamepad (or a Gamepad-like test object)
 */
export function standardizePad(p) {
    if (!p || p.mapping === 'standard') return p;
    const row = FALLBACK_PAD_MAPPINGS.find((m) => m.match(p));
    if (!row) return p;
    return {
        index: p.index, id: p.id, connected: p.connected, timestamp: p.timestamp, mapping: 'standard', fallbackMapping: row.id,
        vibrationActuator: p.vibrationActuator,
        buttons: row.buttons.map((from) => from(p)),
        axes: row.axes.map((i) => Number(p.axes[i]) || 0),
    };
}
