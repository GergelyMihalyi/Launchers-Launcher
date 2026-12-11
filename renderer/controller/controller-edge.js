// The button primitives every view's input is built on: the `BTN` index map, the edge triggers (press / repeat while held / tap vs. hold),
// the focus step of a list and the "▲▼ ✕ ○" `navList` pattern. They read the ONE synthetic pad of `pollGamepad()` (the left stick is
// already folded into the D-pad buttons — renderer/controller/controller-read.js). No DOM access — pure helpers
// (test/controller/controller-edge.test.js). Background: docs/dev/renderer/input.md

import { feedback } from '../feedback.js';

// The DualSense standard button indexes the UI watches. `select`/`start` are the left/right "system" buttons of the W3C Standard
// Gamepad mapping (PS Share/Options, Xbox View/Menu, Switch -/+): `select` opens Settings, `start` the quick system menu
// (renderer/home/quick-power.js).
export const BTN = { cross: 0, circle: 1, square: 2, triangle: 3, l1: 4, r1: 5, l2: 6, r2: 7, select: 8, start: 9, l3: 10, r3: 11, up: 12, down: 13, left: 14, right: 15, ps: 16 };

// Edge trigger: `onPress` only runs at the moment of the press, it does not repeat while the button is held. `states` is a per-view
// object (do not share it between views — the edge states would collide). This replaces the four-liner
//   if (b && !bs.x) { bs.x = true; f(); } else if (!b) { bs.x = false; }
// for every button.
export function edge(states, key, pressed, onPress) {
    if (pressed && !states[key]) {
        states[key] = true;
        onPress();
    } else if (!pressed) {
        states[key] = false;
    }
}

// The CURRENT physical state of an edge-watched button. The `'cancel'` pseudo key = Circle OR PS (as navList watches it too); anything
// else is a button index from the `BTN` map.
export function edgePressed(gp, key) {
    if (key === 'cancel') return !!(gp.buttons[BTN.circle]?.pressed || gp.buttons[BTN.ps]?.pressed);
    return !!gp.buttons[BTN[key]]?.pressed;
}

// Sets the given edge keys to the pad's current physical state. CALL it on every panel close / view step-back: while the panel was open,
// the edge state of the main nav (or the menu) was not updated, so a button still held would count as a new press on the next frame
// (instant launch / quit).
export function syncEdge(states, gp, keys) {
    for (const key of keys) states[key] = edgePressed(gp, key);
}

// Edge trigger WITH REPEAT (sibling of `edge`, for DIRECTION buttons): the first press calls `onPress(false)` immediately, when held
// `onPress(true)` after `delay` ms, then every `interval` ms. No catch-up (at most one fire per poll, time counted against `now`), so a
// slow render does not pile up steps. The timers live in a WeakMap keyed by `states` — reassigning `states = {…}` and `syncEdge` reset
// them. `opts`: { delay = REPEAT_DELAY_MS, interval = REPEAT_INTERVAL_MS, now = performance.now() }.
// ACTION buttons (✕/○/△/□/Start…) need `edge` — repeating would be wrong there.
export const REPEAT_DELAY_MS = 380;
export const REPEAT_INTERVAL_MS = 95;
// Acceleration: after `REPEAT_ACCEL_AFTER` repeats of one held direction (~1.2 s) every further interval is `× REPEAT_ACCEL_SCALE`
// (95 → 57 ms, the letter jump 150 → 90 ms). A short list has stopped at its end by then (`stepIndex`), so in practice only a long one
// speeds up (the ~16 000-row ALL list, a RetroArch system, a big folder). Off with slow repeat — a sudden speed-up would overshoot there.
export const REPEAT_ACCEL_AFTER = 10;
export const REPEAT_ACCEL_SCALE = 0.6;
const _repeatTimers = new WeakMap();
// "Slow repeat" (`feedback.slowRepeat`): the initial delay AND the rate of every held direction are multiplied by this — for users
// with motor difficulties. Set by `applyRepeatPref()` in settings-accessibility.js.
export const SLOW_REPEAT_SCALE = 2.5;
let repeatScale = 1;
export function setRepeatScale(scale) {
    repeatScale = Number(scale) > 0 ? Number(scale) : 1;
}

export function edgeRepeat(states, key, pressed, onPress, opts) {
    const o = opts || {};
    let timers = _repeatTimers.get(states);
    if (!pressed) {
        states[key] = false;
        if (timers) delete timers[key];
        return;
    }
    const now = o.now != null ? o.now : performance.now();
    const delay = (o.delay != null ? o.delay : REPEAT_DELAY_MS) * repeatScale;
    const interval = (o.interval != null ? o.interval : REPEAT_INTERVAL_MS) * repeatScale;
    if (!timers) { timers = {}; _repeatTimers.set(states, timers); }
    const t = timers[key]; // { at: next firing, n: repeats so far }
    if (!states[key]) {
        states[key] = true;
        timers[key] = { at: now + delay, n: 0 };
        onPress(false);
    } else if (!t) {
        timers[key] = { at: now + delay, n: 0 };
    } else if (now >= t.at) {
        t.n += 1;
        const accel = repeatScale === 1 && t.n >= REPEAT_ACCEL_AFTER ? REPEAT_ACCEL_SCALE : 1;
        t.at = now + interval * accel;
        onPress(true);
    }
}

// Short press OR hold on the same button (the home screen card menu's "long ✕" pattern, generalized — the Games panel's "hold ✕ =
// details"): `onHold()` runs once as soon as the button has been held for `holdMs`; if there was no hold, `onTap()` runs on RELEASE of
// the button (either may be left out; `now` / `holdMs` are for tests). Only counts the RISING edge: releasing a button already held on entry (`states[key] === true`) is not a tap. If `onHold()`
// returns `false` (nothing to show on the focused item), the press falls back to a tap (runs on release). The timers — like
// `edgeRepeat` — live in a `WeakMap<states>`: a fresh `states` resets by itself.
export const HOLD_MS = 550;
const _holdTimers = new WeakMap();

/**
 * @param {Record<string, boolean>} states @param {string} key @param {boolean|undefined} pressed
 * @param {{ onTap?: () => void, onHold?: () => (boolean|void), holdMs?: number, now?: number }} handlers
 */
export function edgeHold(states, key, pressed, { onTap, onHold, holdMs = HOLD_MS, now = performance.now() }) {
    let timers = _holdTimers.get(states);
    if (!timers) { timers = {}; _holdTimers.set(states, timers); }
    if (pressed) {
        if (!states[key]) timers[key] = { start: now, fired: false, declined: false };
        states[key] = true;
        const t = timers[key];
        if (t && !t.fired && !t.declined && now - t.start >= holdMs) {
            if (onHold && onHold() !== false) t.fired = true;
            else t.declined = true;
        }
        return;
    }
    const t = timers[key];
    if (states[key] && t && !t.fired && onTap) onTap();
    states[key] = false;
    delete timers[key];
}

// Steps a focus index on an `n`-item list. A fresh press wraps around (the current behavior); while REPEATING (`repeated === true`,
// held direction) it stops at the end/start of the list — a held ▼ must not spin endlessly on a 3-4 row list.
export function stepIndex(idx, d, n, repeated) {
    if (!(n > 0)) return 0;
    if (repeated) return Math.max(0, Math.min(n - 1, idx + d));
    return (((idx + d) % n) + n) % n;
}

// The "▲▼ = focus, ✕ = choose, ○ = back" pattern used by almost every Settings subview. The caller supplies `count` and the
// `move(delta, repeated)` / `onSelect` / `onBack` callbacks (the caller keeps the focus index). `count` 0 → ▲▼ is a no-op, ✕/○ work.
// `feedback('nav'|'launch'|'back')` sounds in one place here (only sound when repeating, no rumble); for `cross`, onSelect() RUNS
// FIRST, so a list that triggers a launch wins with its own `feedback('launch')`.
export function navList(gp, states, { count, move, onSelect, onBack }) {
    edgeRepeat(states, 'up', gp.buttons[BTN.up]?.pressed, (rep) => { if (count) { move(-1, rep); feedback('nav', { repeated: rep }); } });
    edgeRepeat(states, 'down', gp.buttons[BTN.down]?.pressed, (rep) => { if (count) { move(1, rep); feedback('nav', { repeated: rep }); } });
    edge(states, 'cross', gp.buttons[BTN.cross]?.pressed, () => { onSelect(); feedback('nav'); });
    edge(states, 'cancel', edgePressed(gp, 'cancel'), () => { onBack(); feedback('back'); });
}

/** A synthetic gamepad frame with one button pressed (or none) — the keyboard fallback's press / release "nudge" (renderer/main.js,
 * sidebar-home.js), so a handler's edge logic runs exactly as with a controller. */
export function synthPadFrame(btnIndex, pressed) {
    return {
        buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed && i === btnIndex, value: 0 })),
        axes: [0, 0, 0, 0],
    };
}
