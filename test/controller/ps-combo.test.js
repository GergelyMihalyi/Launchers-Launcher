'use strict';

// renderer/controller/ps-combo.js — the PS combos: per-pad detection on the raw pad list + masking the combo's buttons before the merge,
// and the PS + △ disconnect target.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { BTN } = requireRenderer('controller/controller-edge.js');
const { aggregatePad } = requireRenderer('controller/controller-read.js');
const {
    detectPsCombos, maskChordButtons, resolveDisconnectTarget, disconnectDecision,
} = requireRenderer('controller/ps-combo.js');

// `mkPad` builds a buttons array set exactly at the BTN indexes,
// every other index "not pressed".
function mkPad(index, { ps = false, circle = false, triangle = false, square = false, select = false, id = 'test-pad' } = {}) {
    const buttons = new Array(17).fill(null).map(() => ({ pressed: false, value: 0 }));
    buttons[BTN.ps] = { pressed: ps, value: ps ? 1 : 0 };
    buttons[BTN.select] = { pressed: select, value: select ? 1 : 0 };
    buttons[BTN.circle] = { pressed: circle, value: circle ? 1 : 0 };
    buttons[BTN.triangle] = { pressed: triangle, value: triangle ? 1 : 0 };
    buttons[BTN.square] = { pressed: square, value: square ? 1 : 0 };
    return { index, id, buttons, axes: [] };
}

test('detectPsCombos — nothing fires without PS', () => {
    detectPsCombos([]); // reset the module-level state
    const { fired, heldIndices } = detectPsCombos([mkPad(0, { circle: true, triangle: true, square: true })]);
    assert.deepEqual(fired, []);
    assert.equal(heldIndices.size, 0);
});

test('detectPsCombos — PS+Circle/Triangle/Square fires on the rising edge, does not repeat while held', () => {
    detectPsCombos([]);
    let r = detectPsCombos([mkPad(0, { ps: true })]);
    assert.deepEqual(r.fired, []); // only PS, no combo yet
    assert.deepEqual([...r.heldIndices], [0]);

    r = detectPsCombos([mkPad(0, { ps: true, circle: true })]);
    assert.deepEqual(r.fired, [{ padIndex: 0, padId: 'test-pad', combo: 'quit' }]);

    // Circle held, PS held too -> does not fire again.
    r = detectPsCombos([mkPad(0, { ps: true, circle: true })]);
    assert.deepEqual(r.fired, []);

    r = detectPsCombos([mkPad(0, { ps: true, triangle: true })]);
    assert.deepEqual(r.fired, [{ padIndex: 0, padId: 'test-pad', combo: 'disconnect' }]);

    r = detectPsCombos([mkPad(0, { ps: true, square: true })]);
    assert.deepEqual(r.fired, [{ padIndex: 0, padId: 'test-pad', combo: 'identify' }]);
});

test('detectPsCombos — only the Circle/Triangle/Square of the pad holding PS counts as a combo', () => {
    detectPsCombos([]);
    // Pad 0 holds PS, pad 1 (a separate one) now presses Circle -> not a combo.
    const r = detectPsCombos([mkPad(0, { ps: true }), mkPad(1, { circle: true })]);
    assert.deepEqual(r.fired, []);
    assert.deepEqual([...r.heldIndices], [0]);
});

test('detectPsCombos — the state of a disconnected pad is cleared', () => {
    detectPsCombos([]);
    detectPsCombos([mkPad(0, { ps: true, circle: true })]);
    detectPsCombos([]); // the pad disappeared
    // If it "reconnected" with the same index and pressed Circle next to PS right away,
    // that counts as a rising edge again (no "stuck" previous-Circle state).
    const r = detectPsCombos([mkPad(0, { ps: true, circle: true })]);
    assert.deepEqual(r.fired, [{ padIndex: 0, padId: 'test-pad', combo: 'quit' }]);
});

test('detectPsCombos — a button pressed with PS stays masked until released, even after PS is let go first', () => {
    detectPsCombos([]);
    detectPsCombos([mkPad(0, { ps: true, square: true })]); // PS + □ (identify)
    let r = detectPsCombos([mkPad(0, { square: true })]); // PS released a frame before □
    assert.deepEqual([...r.heldIndices], [0]);
    assert.equal(maskChordButtons([mkPad(0, { square: true })], r.heldIndices)[0].buttons[BTN.square].pressed, false);
    assert.equal(aggregatePad(maskChordButtons([mkPad(0, { square: true })], r.heldIndices)).buttons[BTN.square].pressed, false);
    r = detectPsCombos([mkPad(0, { select: true })]); // a PS + Select chord released in the same order
    assert.equal(r.heldIndices.size, 0); // □ released: the latch is gone, a fresh Select is a normal press
    detectPsCombos([mkPad(0, { ps: true, select: true })]);
    assert.deepEqual([...detectPsCombos([mkPad(0, { select: true })]).heldIndices], [0]);
    assert.equal(detectPsCombos([]).heldIndices.size, 0);
});

test('detectPsCombos — a button pressed while the latch masks the pad stays masked too: no fresh press when the latched one goes', () => {
    detectPsCombos([]);
    detectPsCombos([mkPad(0, { ps: true, square: true })]); // PS + □ (identify)
    detectPsCombos([mkPad(0, { square: true })]); // PS let go, □ held (latched)
    detectPsCombos([mkPad(0, { square: true, circle: true })]); // ○ pressed under the mask
    const r = detectPsCombos([mkPad(0, { circle: true })]); // □ released, ○ still held
    assert.deepEqual([...r.heldIndices], [0]);
    assert.equal(aggregatePad(maskChordButtons([mkPad(0, { circle: true })], r.heldIndices)).buttons[BTN.circle].pressed, false);
    assert.equal(detectPsCombos([mkPad(0, {})]).heldIndices.size, 0);
    assert.equal(detectPsCombos([mkPad(0, { circle: true })]).heldIndices.size, 0); // a new ○ is a normal press
});

test('detectPsCombos — a button pressed BEFORE PS is not latched by a later PS press', () => {
    detectPsCombos([]);
    detectPsCombos([mkPad(0, { square: true })]);
    detectPsCombos([mkPad(0, { ps: true, square: true })]); // the chord while □ was already down: masked while PS is held
    const r = detectPsCombos([mkPad(0, { square: true })]);
    assert.deepEqual([...r.heldIndices], [0]); // still held since the chord — stays masked until released
    assert.equal(detectPsCombos([mkPad(0, {})]).heldIndices.size, 0);
    assert.equal(detectPsCombos([mkPad(0, { square: true })]).heldIndices.size, 0); // a later plain □ is never masked
});

test('maskChordButtons — only the Circle/Triangle/Square/Select of the given pad indices is masked', () => {
    const pads = [mkPad(0, { ps: true, circle: true, triangle: true, square: true, select: true }), mkPad(1, { circle: true })];
    const masked = maskChordButtons(pads, new Set([0]));
    assert.equal(masked[0].buttons[BTN.circle].pressed, false);
    assert.equal(masked[0].buttons[BTN.triangle].pressed, false);
    assert.equal(masked[0].buttons[BTN.square].pressed, false);
    assert.equal(masked[0].buttons[BTN.select].pressed, false); // PS + Select = force close (main-side), not Settings
    assert.equal(masked[0].buttons[BTN.ps].pressed, true); // PS itself is NOT masked
    assert.equal(masked[1].buttons[BTN.circle].pressed, true); // other pad untouched
});

test('maskChordButtons — with empty heldIndices it returns the same array', () => {
    const pads = [mkPad(0, { circle: true })];
    assert.equal(maskChordButtons(pads, new Set()), pads);
});

// Regression test (a production crash): the native Gamepad `axes`/`id`/`index` fields are
// GETTERS on Gamepad.prototype, not own enumerable properties — a `{ ...p, buttons }`
// spread would silently drop them, and aggregatePad() would crash on `.length`. The `mkPad()`
// helper returns a plain object (where the spread would be fine), so this test explicitly builds a
// native-Gamepad-like object with getters.
function nativeLikePad(index, buttons) {
    class FakeGamepad {
        get index() { return index; }
        get id() { return 'native-pad'; }
        get buttons() { return buttons; }
        get axes() { return [0.1, -0.2]; }
    }
    return new FakeGamepad();
}

test('maskChordButtons — preserves axes/id/index for a native Gamepad-like (getter-based) pad too', () => {
    const buttons = new Array(17).fill(null).map(() => ({ pressed: false, value: 0 }));
    buttons[BTN.ps] = { pressed: true, value: 1 };
    buttons[BTN.circle] = { pressed: true, value: 1 };
    const pads = [nativeLikePad(0, buttons)];
    const masked = maskChordButtons(pads, new Set([0]));
    assert.equal(masked[0].index, 0);
    assert.equal(masked[0].id, 'native-pad');
    assert.deepEqual(masked[0].axes, [0.1, -0.2]);
    assert.equal(masked[0].buttons[BTN.circle].pressed, false);
    // A downstream aggregatePad() must not crash on the masked pad.
    assert.doesNotThrow(() => aggregatePad(masked));
});

// --- resolveDisconnectTarget (PS+Triangle disconnect target) ---
// Agreed: on disconnect we err on the SAFE side — it only disconnects in an unambiguous case.
const btDev = (mac, type, connected = true) => ({ mac, type, connected });

test('resolveDisconnectTarget — no connected BT controller -> null (probably USB)', () => {
    assert.equal(resolveDisconnectTarget('dualsense', []), null);
    assert.equal(resolveDisconnectTarget('dualsense', [btDev('AA:BB', 'dualsense', false)]), null);
});

test('resolveDisconnectTarget — exactly 1 BT controller -> unambiguous, regardless of type', () => {
    const only = btDev('AA:BB', 'xbox');
    assert.equal(resolveDisconnectTarget('dualsense', [only]), only);
});

test('resolveDisconnectTarget — 2+ BT controllers, a unique type match -> that one', () => {
    const ds = btDev('AA:BB', 'dualsense');
    const xb = btDev('CC:DD', 'xbox');
    assert.equal(resolveDisconnectTarget('xbox', [ds, xb]), xb);
});

test('resolveDisconnectTarget — 2+ BT controllers of the same type -> null (we do not guess)', () => {
    const ds1 = btDev('AA:BB', 'dualsense');
    const ds2 = btDev('CC:DD', 'dualsense');
    assert.equal(resolveDisconnectTarget('dualsense', [ds1, ds2]), null);
});

// --- disconnectDecision (PS+Triangle, by evdev MAC) ---

test('disconnectDecision — the evdev MAC is that of a connected BT controller -> exactly that one', () => {
    const bt = [
        { mac: 'AA:AA:AA:AA:AA:AA', connected: true, type: 'dualsense' },
        { mac: 'BB:BB:BB:BB:BB:BB', connected: true, type: 'dualsense' },
    ];
    assert.deepEqual(disconnectDecision({ ok: true, matched: true, mac: 'bb:bb:bb:bb:bb:bb' }, bt),
        { action: 'disconnect', mac: 'BB:BB:BB:BB:BB:BB' });
});

test('disconnectDecision — hit without MAC / non-BT MAC / disconnected -> wired', () => {
    const bt = [{ mac: 'AA:AA:AA:AA:AA:AA', connected: false }];
    assert.deepEqual(disconnectDecision({ ok: true, matched: true, mac: null }, bt), { action: 'wired' });
    assert.deepEqual(disconnectDecision({ ok: true, matched: true, mac: 'CC:CC:CC:CC:CC:CC' }, bt), { action: 'wired' });
    assert.deepEqual(disconnectDecision({ ok: true, matched: true, mac: 'AA:AA:AA:AA:AA:AA' }, bt), { action: 'wired' });
});

test('disconnectDecision — no unambiguous evdev hit -> fallback', () => {
    assert.deepEqual(disconnectDecision({ ok: true, matched: false, mac: null }, []), { action: 'fallback' });
    assert.deepEqual(disconnectDecision({ ok: false, matched: false, mac: null }, []), { action: 'fallback' });
    assert.deepEqual(disconnectDecision(null, []), { action: 'fallback' });
});
