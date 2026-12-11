// Reading the controllers into ONE synthetic pad per frame: every connected pad merged (`aggregatePad`), with the left stick folded
// into the D-pad buttons (`foldLeftStick`) — so a handler reads a direction ONLY from `BTN.up/down/left/right` and the stick works in
// every view, the future ones included. Pure helpers exported (test/controller/controller-read.test.js); the poll loop that calls them
// is renderer/gamepad.js. Background: docs/dev/renderer/input.md#left-stick

import { classifyController } from '../../shared/controller-id.js';
import { BTN } from './controller-edge.js';
import { standardizePad } from './pad-mapping.js';

export const AXIS_THRESHOLD = 0.5; // a stick direction becomes "pressed" past this deflection…
export const STICK_RELEASE = 0.35; // …and is released only below this one (hysteresis: no double step around the threshold)
const STICK_SWITCH_MARGIN = 0.2; // a held direction gives way to the other axis only once that leads by this much
export const DEADZONE = 0.2; // below this a stick counts as resting (idle activity)

// All connected, "connected" pads (getGamepads() may return null holes), each in the standard layout — a pad Chromium left unmapped is
// remapped where its raw layout is known (pad-mapping.js).
export function getPads() {
    return Array.from(navigator.getGamepads()).filter((p) => p && p.connected).map(standardizePad);
}

// The PHYSICAL pad in use — the merged pad drops it; the button labels follow its type (controller-labels.js) and the navigation rumble
// goes to it alone (feedback.js `setRumblePad`). It is the pad with the last FRESH input: a button newly pressed or a stick newly
// pushed past AXIS_THRESHOLD — so a pad lying with a button held / a drifting stick does not keep the role while another one is used.
let heldInputsPrev = new Map(); // pad.index -> the input keys held in the previous frame
let lastActivePadIndex = null;

function heldInputs(p) {
    const keys = new Set();
    (p.buttons || []).forEach((b, i) => { if (b && b.pressed) keys.add(`b${i}`); });
    (p.axes || []).forEach((a, i) => { if (typeof a === 'number' && Math.abs(a) > AXIS_THRESHOLD) keys.add(`a${i}${a < 0 ? '-' : '+'}`); });
    return keys;
}

// Called once a frame with getPads(); returns the pad in use, or null (none used yet / it disconnected).
export function trackActivePad(pads) {
    const next = new Map();
    for (const p of pads) {
        const held = heldInputs(p);
        const prev = heldInputsPrev.get(p.index);
        if ([...held].some((k) => !prev || !prev.has(k))) lastActivePadIndex = p.index;
        next.set(p.index, held);
    }
    heldInputsPrev = next;
    const pad = pads.find((p) => p.index === lastActivePadIndex) || null;
    if (!pad) lastActivePadIndex = null;
    return pad;
}

/** @param {{ id?: string } | null} pad */
export function padType(pad) {
    return pad ? classifyController(pad.id) : null;
}

// Synthetic "merged" pad: buttons[i].pressed = pressed on any pad, axes[i] = the value with the biggest absolute deflection across
// the pads. Every call site uses it as `gp.buttons[i]?.pressed`, just like a single pad.
export function aggregatePad(pads) {
    if (!pads.length) return null;
    const nButtons = pads.reduce((m, p) => Math.max(m, p.buttons.length), 0);
    const buttons = [];
    for (let i = 0; i < nButtons; i++) {
        let pressed = false;
        let value = 0;
        for (const p of pads) {
            const b = p.buttons[i];
            if (!b) continue;
            if (b.pressed) pressed = true;
            if (Math.abs(b.value) > Math.abs(value)) value = b.value;
        }
        buttons.push({ pressed, value });
    }
    const nAxes = pads.reduce((m, p) => Math.max(m, p.axes.length), 0);
    const axes = [];
    for (let i = 0; i < nAxes; i++) {
        let v = 0;
        for (const p of pads) {
            const a = p.axes[i];
            if (typeof a === 'number' && Math.abs(a) > Math.abs(v)) v = a;
        }
        axes.push(v);
    }
    return { buttons, axes };
}

// The left stick (x = axes[0], y = axes[1], up = negative) as ONE D-pad direction, or null. Only the DOMINANT axis counts: pushing ▼
// slightly askew must not also step ◀▶ (in Settings that would change a value). `held` = the previous frame's result: it stays while
// its component is past `STICK_RELEASE` and the other axis does not lead by `STICK_SWITCH_MARGIN`.
export function stickDirection(x, y, held) {
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    if (held) {
        const along = held === 'up' ? -y : held === 'down' ? y : held === 'left' ? -x : x;
        const across = held === 'up' || held === 'down' ? ax : ay;
        if (along >= STICK_RELEASE && across - along < STICK_SWITCH_MARGIN) return held;
    }
    if (Math.max(ax, ay) < AXIS_THRESHOLD) return null;
    if (ax > ay) return x < 0 ? 'left' : 'right';
    return y < 0 ? 'up' : 'down';
}

// A copy of `gp` with the `dir` D-pad button pressed (holes up to it filled with released buttons); no `dir` → `gp` itself.
export function withDpadPressed(gp, dir) {
    if (!dir) return gp;
    const idx = BTN[dir];
    const buttons = gp.buttons.slice();
    for (let i = 0; i <= idx; i++) if (!buttons[i]) buttons[i] = { pressed: false, value: 0 };
    buttons[idx] = { pressed: true, value: 1 };
    return { buttons, axes: gp.axes };
}

// The stick direction of the previous frame (the hysteresis of `stickDirection`).
let stickHeldDir = null;

// `gp` with the left stick folded into the D-pad — the ONE place where the stick becomes a direction. pollGamepad() calls it on the
// pad it hands to every handler, `currentPad()` on a one-off read.
export function foldLeftStick(gp) {
    if (!gp) return gp;
    const axes = gp.axes || [];
    stickHeldDir = stickDirection(Number(axes[0]) || 0, Number(axes[1]) || 0, stickHeldDir);
    return withDpadPressed(gp, stickHeldDir);
}

// The current state of every controller as one pad, stick included — for a read outside the poll loop (`syncEdge` on a return).
export function currentPad() {
    return foldLeftStick(aggregatePad(getPads()));
}
