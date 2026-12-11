// @ts-check
'use strict';

// The pure side of the evdev pad watcher (./evdev-pads.js): decoding the kernel's data — the `struct input_event` records, the sysfs
// key-capability bitmask, the `uniq` MAC — and the per-pad button state (PS / Select / face) with the PS-combo and PS + Select hold
// decisions. No I/O. Background: docs/dev/devices.md#which-pad-pressed-the-ps-combo-evdev

const EV_SYN = 0;
const EV_KEY = 1;
const SYN_DROPPED = 3;
const BTN_GAMEPAD = 0x130; // = BTN_SOUTH — the gamepad-class marker in the capabilities
const BTN_SELECT = 0x13a;  // Create/Share (DualSense/DS4) / View/Back (Xbox)
const BTN_MODE = 0x13c;    // PS / Xbox / Home button
const FACE_MIN = 0x130;    // BTN_SOUTH..BTN_WEST (0x130..0x134)
const FACE_MAX = 0x134;
const EVENT_SIZE = 24;     // struct input_event x86_64-en: timeval (16) + u16 type + u16 code + s32 value
const COMBO_WINDOW_MS = 600;
// PS + Select held this long = force close the app launched from the launcher (`onHoldCombo`). A hold time, not a timeout —
// like the renderer's hold constants it deliberately does not live in lib/timings.js.
const HOLD_COMBO_MS = 2000;

const MAC_RE = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;

/**
 * Is `bit` set in the sysfs `capabilities/key` bitmask of hex words (most significant word first,
 * 64 bits per word).
 * @param {string} capsHex
 * @param {number} bit
 */
function hasKeyBit(capsHex, bit) {
    const words = String(capsHex || '').trim().split(/\s+/).filter(Boolean).reverse();
    const word = words[Math.floor(bit / 64)];
    if (!word) return false;
    try {
        return ((BigInt('0x' + word) >> BigInt(bit % 64)) & 1n) === 1n;
    } catch {
        return false;
    }
}

/** @param {string} s @returns {string|null} uppercase MAC or null (empty / 000000000000 / not a MAC) */
function normalizeUniq(s) {
    const v = String(s || '').trim().toUpperCase();
    if (!MAC_RE.test(v) || v === '00:00:00:00:00:00') return null;
    return v;
}

/**
 * @param {Buffer} buf
 * @param {number} [len]
 * @returns {{ type: number, code: number, value: number }[]}
 */
function parseInputEvents(buf, len = buf.length) {
    const out = [];
    for (let off = 0; off + EVENT_SIZE <= len; off += EVENT_SIZE) {
        out.push({
            type: buf.readUInt16LE(off + 16),
            code: buf.readUInt16LE(off + 18),
            value: buf.readInt32LE(off + 20),
        });
    }
    return out;
}

/** @typedef {{ ps: boolean, select: boolean, lastFaceAt: number, holdSince: number|null, holdFired: boolean }} PadState */

/** @returns {PadState} */
function emptyPadState() {
    return { ps: false, select: false, lastFaceAt: 0, holdSince: null, holdFired: false };
}

/**
 * @param {PadState} state  (mutated in place)
 * @param {{ type: number, code: number, value: number }[]} events
 * @param {number} now
 */
function applyEvents(state, events, now) {
    for (const ev of events) {
        if (ev.type === EV_SYN && ev.code === SYN_DROPPED) {
            // The kernel buffer overflowed — the button state is uncertain, reset conservatively.
            state.ps = false;
            state.select = false;
            state.lastFaceAt = 0;
        } else if (ev.type === EV_KEY) {
            if (ev.code === BTN_MODE) state.ps = ev.value !== 0;
            else if (ev.code === BTN_SELECT) state.select = ev.value !== 0;
            else if (ev.code >= FACE_MIN && ev.code <= FACE_MAX && ev.value === 1) state.lastFaceAt = now;
        }
    }
    return state;
}

/**
 * The PS + Select hold: `true` ONCE per hold, when both have been held continuously for `holdMs`; releasing either re-arms it.
 * Evaluated on every tick (`pollMs`), so the actual trigger is at most one tick late.
 * @param {PadState} state  (mutated in place)
 * @param {number} now
 * @param {number} [holdMs]
 */
function checkHoldCombo(state, now, holdMs = HOLD_COMBO_MS) {
    if (!state.ps || !state.select) {
        state.holdSince = null;
        state.holdFired = false;
        return false;
    }
    if (state.holdSince === null) state.holdSince = now;
    if (state.holdFired || now - state.holdSince < holdMs) return false;
    state.holdFired = true;
    return true;
}

/**
 * On which device is PS held NOW, with a face button pressed within `windowMs`?
 * Exactly 1 match → `{ matched: true, mac }` (`mac` may be `null`: a pad without a MAC, e.g. a
 * generic USB pad); 0 or 2+ → `{ matched: false, mac: null }` (no guessing).
 * @param {{ mac: string|null, state: { ps: boolean, lastFaceAt: number } }[]} devices
 * @param {number} now
 * @param {number} [windowMs]
 */
function pickComboPad(devices, now, windowMs = COMBO_WINDOW_MS) {
    const hits = (devices || []).filter((d) => d.state.ps && d.state.lastFaceAt > 0 && now - d.state.lastFaceAt <= windowMs);
    if (hits.length !== 1) return { matched: false, mac: null };
    return { matched: true, mac: hits[0].mac };
}

module.exports = {
    EV_KEY, EV_SYN, SYN_DROPPED, BTN_GAMEPAD, BTN_SELECT, BTN_MODE, EVENT_SIZE, COMBO_WINDOW_MS, HOLD_COMBO_MS,
    hasKeyBit, normalizeUniq, parseInputEvents, emptyPadState, applyEvents, checkHoldCombo, pickComboPad,
};
