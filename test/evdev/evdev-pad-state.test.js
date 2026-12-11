'use strict';

// lib/evdev/evdev-pad-state.js — the pure parts of the PS-combo controller identification: the capability bits, the uniq MAC, the input_event
// records, the per-pad button state, the PS + Select hold and the combo pad choice.

const test = require('node:test');
const assert = require('node:assert/strict');
const ev = require('../../lib/evdev/evdev-pad-state.js');

// DualSense key capabilities measured on the machine (input39).
const DUALSENSE_CAPS = '7fdb000000000000 0 0 0 0';

function evBuf(events) {
    const b = Buffer.alloc(ev.EVENT_SIZE * events.length);
    events.forEach(([type, code, value], i) => {
        b.writeUInt16LE(type, i * 24 + 16);
        b.writeUInt16LE(code, i * 24 + 18);
        b.writeInt32LE(value, i * 24 + 20);
    });
    return b;
}

test('hasKeyBit: DualSense caps — BTN_GAMEPAD + BTN_MODE yes, BTN_C no', () => {
    assert.equal(ev.hasKeyBit(DUALSENSE_CAPS, ev.BTN_GAMEPAD), true);
    assert.equal(ev.hasKeyBit(DUALSENSE_CAPS, ev.BTN_MODE), true);
    assert.equal(ev.hasKeyBit(DUALSENSE_CAPS, 0x132), false);
    assert.equal(ev.hasKeyBit('0', ev.BTN_GAMEPAD), false);
    assert.equal(ev.hasKeyBit('', ev.BTN_MODE), false);
    assert.equal(ev.hasKeyBit('zz', 0), false);
});

test('normalizeUniq: MAC uppercased, empty/null/garbage → null', () => {
    assert.equal(ev.normalizeUniq('02:00:00:00:00:a1\n'), '02:00:00:00:00:A1');
    assert.equal(ev.normalizeUniq(''), null);
    assert.equal(ev.normalizeUniq('000000000000'), null);
    assert.equal(ev.normalizeUniq('00:00:00:00:00:00'), null);
    assert.equal(ev.normalizeUniq('usb-0000:00:14.0-1'), null);
});

test('parseInputEvents + applyEvents: PS down/up, face-button timestamp, SYN_DROPPED resets', () => {
    const events = ev.parseInputEvents(evBuf([[1, ev.BTN_MODE, 1], [1, 0x134, 1], [0, 0, 0]]));
    assert.deepEqual(events[0], { type: 1, code: ev.BTN_MODE, value: 1 });
    const st = ev.applyEvents(ev.emptyPadState(), events, 1000);
    assert.deepEqual(st, { ps: true, select: false, lastFaceAt: 1000, holdSince: null, holdFired: false });
    ev.applyEvents(st, [{ type: 1, code: 0x134, value: 0 }], 1100); // release does not update
    assert.equal(st.lastFaceAt, 1000);
    ev.applyEvents(st, [{ type: 1, code: 0x130, value: 2 }], 1200); // nor autorepeat
    assert.equal(st.lastFaceAt, 1000);
    ev.applyEvents(st, [{ type: 1, code: ev.BTN_SELECT, value: 1 }], 1250);
    assert.equal(st.select, true);
    ev.applyEvents(st, [{ type: 0, code: ev.SYN_DROPPED, value: 0 }], 1300);
    assert.deepEqual(st, { ps: false, select: false, lastFaceAt: 0, holdSince: null, holdFired: false });
    // Truncated buffer: only the complete 24-byte records.
    assert.equal(ev.parseInputEvents(Buffer.alloc(30)).length, 1);
});

test('checkHoldCombo: PS + Select held for holdMs fires ONCE; releasing either re-arms it', () => {
    const st = ev.emptyPadState();
    assert.equal(ev.checkHoldCombo(st, 0, 2000), false);
    ev.applyEvents(st, [{ type: 1, code: ev.BTN_MODE, value: 1 }], 0);
    assert.equal(ev.checkHoldCombo(st, 100, 2000), false); // PS alone: nothing
    ev.applyEvents(st, [{ type: 1, code: ev.BTN_SELECT, value: 1 }], 500);
    assert.equal(ev.checkHoldCombo(st, 500, 2000), false); // the hold starts now
    assert.equal(ev.checkHoldCombo(st, 2400, 2000), false);
    assert.equal(ev.checkHoldCombo(st, 2500, 2000), true);
    assert.equal(ev.checkHoldCombo(st, 4000, 2000), false); // still held: no repeat
    ev.applyEvents(st, [{ type: 1, code: ev.BTN_SELECT, value: 0 }], 4100);
    assert.equal(ev.checkHoldCombo(st, 4100, 2000), false);
    ev.applyEvents(st, [{ type: 1, code: ev.BTN_SELECT, value: 1 }], 4200);
    assert.equal(ev.checkHoldCombo(st, 4200, 2000), false);
    assert.equal(ev.checkHoldCombo(st, 6200, 2000), true); // a new hold fires again
});

test('checkHoldCombo: a short tap (released before holdMs) does not fire', () => {
    const st = ev.applyEvents(ev.emptyPadState(), [{ type: 1, code: ev.BTN_MODE, value: 1 }, { type: 1, code: ev.BTN_SELECT, value: 1 }], 0);
    assert.equal(ev.checkHoldCombo(st, 0, 2000), false);
    ev.applyEvents(st, [{ type: 1, code: ev.BTN_MODE, value: 0 }], 1500);
    assert.equal(ev.checkHoldCombo(st, 1500, 2000), false);
    assert.equal(ev.checkHoldCombo(st, 5000, 2000), false);
});

test('pickComboPad: exactly 1 hit → MAC; 0 / 2+ / expired window → none', () => {
    const a = { mac: 'AA:AA:AA:AA:AA:AA', state: { ps: true, lastFaceAt: 900 } };
    const b = { mac: 'BB:BB:BB:BB:BB:BB', state: { ps: false, lastFaceAt: 950 } };
    assert.deepEqual(ev.pickComboPad([a, b], 1000), { matched: true, mac: a.mac });
    assert.deepEqual(ev.pickComboPad([a, { ...b, state: { ps: true, lastFaceAt: 990 } }], 1000), { matched: false, mac: null });
    assert.deepEqual(ev.pickComboPad([a], 900 + ev.COMBO_WINDOW_MS + 1), { matched: false, mac: null });
    assert.deepEqual(ev.pickComboPad([{ mac: 'CC:CC:CC:CC:CC:CC', state: { ps: true, lastFaceAt: 0 } }], 1000), { matched: false, mac: null });
    assert.deepEqual(ev.pickComboPad([{ mac: null, state: { ps: true, lastFaceAt: 990 } }], 1000), { matched: true, mac: null });
    assert.deepEqual(ev.pickComboPad([], 1000), { matched: false, mac: null });
});
