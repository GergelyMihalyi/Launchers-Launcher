'use strict';

// Reading the controllers: `aggregatePad` makes one synthetic pad from several pads (buttons[i].pressed = pressed on any,
// axes[i] = the largest absolute deflection), and `foldLeftStick` turns the left stick into ONE D-pad button (dominant axis,
// hysteresis) — renderer/controller/controller-read.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { BTN } = requireRenderer('controller/controller-edge.js');
const {
    AXIS_THRESHOLD, STICK_RELEASE,
    aggregatePad, trackActivePad, padType, stickDirection, withDpadPressed, foldLeftStick,
} = requireRenderer('controller/controller-read.js');

const pad = (buttons, axes = []) => ({
    buttons: buttons.map((b) => (typeof b === 'number' ? { pressed: b > 0.5, value: b } : b)),
    axes,
});

test('no pad -> null', () => {
    assert.equal(aggregatePad([]), null);
});

test('one pad -> the same buttons/axes', () => {
    const gp = aggregatePad([pad([0, 1, 0], [0.3, -0.2])]);
    assert.equal(gp.buttons[1].pressed, true);
    assert.equal(gp.buttons[0].pressed, false);
    assert.deepEqual(gp.axes, [0.3, -0.2]);
});

test('buttons[i].pressed = OR over all pads', () => {
    const gp = aggregatePad([pad([0, 0]), pad([1, 0]), pad([0, 0])]);
    assert.equal(gp.buttons[0].pressed, true);
    assert.equal(gp.buttons[1].pressed, false);
});

test('axes[i] = the value with the largest absolute deflection', () => {
    const gp = aggregatePad([pad([], [0.1, -0.9]), pad([], [-0.4, 0.2])]);
    assert.equal(gp.axes[0], -0.4); // |−0.4| > |0.1|
    assert.equal(gp.axes[1], -0.9); // |−0.9| > |0.2|
});

test('different button/axis count: aligns to the longest', () => {
    const gp = aggregatePad([pad([1]), pad([0, 0, 1], [0.5])]);
    assert.equal(gp.buttons.length, 3);
    assert.equal(gp.buttons[2].pressed, true);
    assert.equal(gp.axes.length, 1);
});

// trackActivePad — the PHYSICAL pad in use = the one with the last FRESH input (a button newly pressed, a stick newly pushed past
// AXIS_THRESHOLD); the labels follow its type, the navigation rumble goes to it alone. Module state: each test starts with `[]` (reset).
const idPad = (index, id, buttons = [], axes = []) => ({
    index,
    id,
    buttons: buttons.map((b) => ({ pressed: b > 0.5, value: b })),
    axes,
});
const DS = 'DualSense Wireless Controller (Vendor: 054c Product: 0ce6)';
const DS4 = 'Wireless Controller (Vendor: 054c Product: 09cc)';
const XBOX = 'Xbox Wireless Controller (Vendor: 045e Product: 0b13)';

test('trackActivePad — no pad / no input yet -> null', () => {
    assert.equal(trackActivePad([]), null);
    assert.equal(trackActivePad([idPad(0, XBOX, [0, 0], [0.3])]), null, 'a stick under the threshold is no input');
});

test('trackActivePad — a button press picks the pad, and it stays picked after the release', () => {
    trackActivePad([]);
    assert.equal(trackActivePad([idPad(0, DS, [0, 0]), idPad(1, XBOX, [0, 1])]).index, 1);
    assert.equal(trackActivePad([idPad(0, DS, [0, 0]), idPad(1, XBOX, [0, 0])]).index, 1);
});

test('trackActivePad — a stick pushed past AXIS_THRESHOLD is fresh input too', () => {
    trackActivePad([]);
    assert.equal(trackActivePad([idPad(0, DS, [0], [0, 0]), idPad(1, XBOX, [0], [0, 0.9])]).index, 1);
});

test('trackActivePad — another pad\'s fresh press takes over; a held button / drifting stick does not take it back', () => {
    trackActivePad([]);
    trackActivePad([idPad(0, DS4, [1, 0], [0.8]), idPad(1, DS, [0, 0])]);
    assert.equal(trackActivePad([idPad(0, DS4, [1, 0], [0.8]), idPad(1, DS, [0, 1])]).index, 1);
    assert.equal(trackActivePad([idPad(0, DS4, [1, 0], [0.8]), idPad(1, DS, [0, 0])]).index, 1, 'pad 0 only holds what it held');
    assert.equal(trackActivePad([idPad(0, DS4, [1, 1], [0.8]), idPad(1, DS, [0, 0])]).index, 0, 'a new button on pad 0');
});

test('trackActivePad — the pad in use disconnects -> null, and a pad later in its slot is not picked without a press', () => {
    trackActivePad([]);
    trackActivePad([idPad(0, DS, [1])]);
    assert.equal(trackActivePad([]), null);
    assert.equal(trackActivePad([idPad(0, XBOX, [0])]), null);
});

test('padType — the classified type of the pad, null for none', () => {
    assert.equal(padType(idPad(0, XBOX)), 'xbox');
    assert.equal(padType(idPad(0, DS)), 'dualsense');
    assert.equal(padType(null), null);
});

// stickDirection — the left stick as one D-pad direction (up = negative y, like the Gamepad API).

test('stickDirection — resting / below the threshold -> null', () => {
    assert.equal(stickDirection(0, 0, null), null);
    assert.equal(stickDirection(0.3, -0.4, null), null);
    assert.equal(stickDirection(0, AXIS_THRESHOLD - 0.01, null), null);
});

test('stickDirection — past the threshold -> the four directions', () => {
    assert.equal(stickDirection(0, -0.9, null), 'up');
    assert.equal(stickDirection(0, 0.9, null), 'down');
    assert.equal(stickDirection(-0.9, 0, null), 'left');
    assert.equal(stickDirection(0.9, 0, null), 'right');
});

test('stickDirection — only the dominant axis counts (▼ pushed askew does not also step ◀▶)', () => {
    assert.equal(stickDirection(0.6, 0.8, null), 'down');
    assert.equal(stickDirection(-0.8, -0.6, null), 'left');
});

test('stickDirection — hysteresis: a held direction stays until STICK_RELEASE, a fresh one needs AXIS_THRESHOLD', () => {
    const between = (AXIS_THRESHOLD + STICK_RELEASE) / 2;
    assert.equal(stickDirection(0, between, 'down'), 'down');
    assert.equal(stickDirection(0, between, null), null);
    assert.equal(stickDirection(0, STICK_RELEASE - 0.01, 'down'), null);
});

test('stickDirection — a held direction gives way only when the other axis clearly leads', () => {
    assert.equal(stickDirection(0.75, -0.7, 'up'), 'up'); // around the diagonal: no flicker between ▲ and ▶
    assert.equal(stickDirection(0.95, -0.4, 'up'), 'right');
});

test('stickDirection — flicked to the opposite side in one frame -> the new direction', () => {
    assert.equal(stickDirection(0, 0.9, 'up'), 'down');
});

test('withDpadPressed — presses the D-pad button, fills the holes, leaves the input alone', () => {
    const gp = { buttons: [{ pressed: true, value: 1 }], axes: [0, 0.9] };
    const out = withDpadPressed(gp, 'down');
    assert.equal(out.buttons[BTN.down].pressed, true);
    assert.equal(out.buttons[BTN.cross].pressed, true);
    for (let i = 1; i < BTN.down; i++) assert.equal(out.buttons[i].pressed, false, `button ${i}`);
    assert.deepEqual(out.axes, [0, 0.9]);
    assert.equal(gp.buttons.length, 1); // not mutated
    assert.equal(withDpadPressed(gp, null), gp);
});

test('foldLeftStick — a stick push arrives as a D-pad press, released with the stick (frame by frame)', () => {
    const frame = (x, y) => foldLeftStick({ buttons: [], axes: [x, y] });
    assert.ok(!frame(0, 0).buttons[BTN.down]?.pressed);
    assert.equal(frame(0, 0.9).buttons[BTN.down].pressed, true);
    assert.equal(frame(0, 0.45).buttons[BTN.down].pressed, true); // still held (hysteresis)
    assert.ok(!frame(0, 0.1).buttons[BTN.down]?.pressed);
    const left = frame(-0.9, 0.1);
    assert.equal(left.buttons[BTN.left].pressed, true);
    assert.ok(!left.buttons[BTN.down]?.pressed);
    frame(0, 0);
});

test('foldLeftStick — the D-pad keeps working with the stick resting; no pad -> null', () => {
    const buttons = [];
    buttons[BTN.up] = { pressed: true, value: 1 };
    assert.equal(foldLeftStick({ buttons, axes: [0, 0] }).buttons[BTN.up].pressed, true);
    assert.equal(foldLeftStick({ buttons: [], axes: [] }).buttons[BTN.up], undefined);
    assert.equal(foldLeftStick(null), null);
});
