'use strict';

// renderer/controller/pad-mapping.js — a pad Chromium left unmapped turned into the standard layout. The raw layout below is what
// Electron 45 reported for a virtual 0000:0000 "Xbox Wireless Controller" (uinput, the real pad's BT HID capabilities): 15 buttons in
// joydev order with the C / Z / TL2 / TR2 gaps, 8 axes (LX LY RX RY RT LT hatX hatY), triggers resting at 0.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { BTN } = requireRenderer('controller/controller-edge.js');
const { standardizePad, FALLBACK_PAD_MAPPINGS } = requireRenderer('controller/pad-mapping.js');

const RAW = { A: 0, B: 1, X: 3, Y: 4, LB: 6, RB: 7, View: 10, Menu: 11, Xbox: 12, LS: 13, RS: 14 };

/** A raw (unmapped) BT Xbox pad with the given raw buttons held and axes set. */
function rawXbox({ held = [], axes = {} } = {}) {
    const ax = [0, 0, 0, 0, 0, 0, 0, 0];
    for (const [i, v] of Object.entries(axes)) ax[Number(i)] = v;
    return {
        index: 2, id: 'Xbox Wireless Controller (Vendor: 0000 Product: 0000)', mapping: '', connected: true, timestamp: 1,
        buttons: Array.from({ length: 15 }, (_, i) => ({ pressed: held.includes(i), touched: held.includes(i), value: held.includes(i) ? 1 : 0 })),
        axes: ax,
    };
}
const pressedOf = (p) => p.buttons.map((b, i) => (b.pressed ? i : -1)).filter((i) => i >= 0);

test('a standard pad, an unknown pad and nothing pass through unchanged', () => {
    const std = { mapping: 'standard', id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b20)', buttons: [], axes: [] };
    assert.equal(standardizePad(std), std);
    const unknown = { mapping: '', id: 'Some Generic Pad (Vendor: 1234 Product: 5678)', buttons: Array(12).fill({ pressed: false }), axes: [0, 0] };
    assert.equal(standardizePad(unknown), unknown);
    assert.equal(standardizePad(null), null);
});

test('the raw BT Xbox: every face / system button lands on its standard index (Y = △, X = □, Xbox = PS)', () => {
    const expect = {
        A: BTN.cross, B: BTN.circle, X: BTN.square, Y: BTN.triangle, LB: BTN.l1, RB: BTN.r1,
        View: BTN.select, Menu: BTN.start, LS: BTN.l3, RS: BTN.r3, Xbox: BTN.ps,
    };
    for (const [name, std] of Object.entries(expect)) {
        const p = standardizePad(rawXbox({ held: [RAW[name]] }));
        assert.deepEqual(pressedOf(p), [std], name);
    }
});

test('the raw BT Xbox: the hat is the D-pad, the triggers count past half way (resting 0 is not pressed)', () => {
    assert.deepEqual(pressedOf(standardizePad(rawXbox())), [], 'nothing held → nothing pressed (raw triggers rest at 0)');
    assert.deepEqual(pressedOf(standardizePad(rawXbox({ axes: { 7: -1 } }))), [BTN.up]);
    assert.deepEqual(pressedOf(standardizePad(rawXbox({ axes: { 7: 1 } }))), [BTN.down]);
    assert.deepEqual(pressedOf(standardizePad(rawXbox({ axes: { 6: -1 } }))), [BTN.left]);
    assert.deepEqual(pressedOf(standardizePad(rawXbox({ axes: { 6: 1 } }))), [BTN.right]);
    assert.deepEqual(pressedOf(standardizePad(rawXbox({ axes: { 5: 1 } }))), [BTN.l2]);
    assert.deepEqual(pressedOf(standardizePad(rawXbox({ axes: { 4: 1 } }))), [BTN.r2]);
});

test('the raw BT Xbox: a full standard pad — 17 buttons, the two sticks as axes 0–3, identity kept', () => {
    const p = standardizePad(rawXbox({ axes: { 0: -0.9, 1: 0.4, 2: 0.3, 3: -0.7 } }));
    assert.equal(p.buttons.length, 17);
    assert.deepEqual(p.axes, [-0.9, 0.4, 0.3, -0.7]);
    assert.equal(p.mapping, 'standard');
    assert.equal(p.fallbackMapping, 'xbox-bt-hid');
    assert.equal(p.index, 2);
    assert.match(p.id, /Xbox/);
});

test('every fallback row builds the 17 standard buttons and the 4 stick axes', () => {
    for (const row of FALLBACK_PAD_MAPPINGS) {
        assert.equal(row.buttons.length, 17, row.id);
        assert.equal(row.axes.length, 4, row.id);
    }
});
