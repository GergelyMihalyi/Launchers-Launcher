'use strict';

// renderer/settings/devices/settings-bt.js — the focus after a Bluetooth push: it follows the device's row among ALL navigable rows
// (paired → "Search" → found), so a failed pairing keeps it on the found device instead of a paired one (the retry ✕ disconnected that).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../../helpers/renderer-env.js');

const { btState, btRowIndexFor } = requireRenderer('settings/devices/settings-bt.js');

const A = { mac: 'AA:AA:AA:AA:AA:AA', name: 'Pad A', connected: true };
const F = { mac: 'FF:FF:FF:FF:FF:FF', name: 'Pad F' };

test('btRowIndexFor — a failed pairing keeps the focus on the found device (rows: A, search, F)', () => {
    Object.assign(btState.controller, { list: [A], found: [F], scanning: false, focusIndex: 2 });
    assert.equal(btRowIndexFor('controller', F.mac), 2);
});

test('btRowIndexFor — a paired device is found in the list; an unknown MAC keeps the focus clamped to every row', () => {
    Object.assign(btState.controller, { list: [A], found: [F], scanning: false, focusIndex: 2 });
    assert.equal(btRowIndexFor('controller', A.mac), 0);
    assert.equal(btRowIndexFor('controller', 'CC:CC:CC:CC:CC:CC'), 2);
    Object.assign(btState.controller, { list: [A], found: [], scanning: true, focusIndex: 5 });
    assert.equal(btRowIndexFor('controller', 'CC:CC:CC:CC:CC:CC'), 0);
    Object.assign(btState.controller, { list: [], found: [], scanning: true, focusIndex: 3 });
    assert.equal(btRowIndexFor('controller', null), 0);
});

// Re-entering the view while a pairing runs (○ leaves it in the background; main takes one pairing at a time).
const { stubLauncher } = require('../../helpers/renderer-env.js');
const settings = requireRenderer('settings/settings.js');
const { wireBtPushes } = requireRenderer('ipc/bt-pushes.js');
const flush = () => new Promise((r) => setImmediate(r));

test('a pairing still running at re-entry keeps its row busy (and found); main\'s "busy" answer releases only the row it refused', async () => {
    let push = null;
    globalThis.launcher = stubLauncher({ listBtDevices: async () => ({ ok: true, items: [A] }), onBtDeviceChanged: (cb) => { push = cb; } });
    wireBtPushes();
    Object.assign(btState.controller, { list: [A], found: [F], scanning: false, busyMac: F.mac, prompt: { type: 'display', code: '1234', mac: F.mac } });
    settings.setSettingsView('bt-controller');
    await settings.SETTINGS_VIEWS['bt-controller'].open();
    await flush();
    assert.equal(btState.controller.busyMac, F.mac);
    assert.deepEqual(btState.controller.found, [F]);
    assert.equal(btState.controller.prompt.code, '1234');
    push({ kind: 'controller', success: false, action: 'pair', mac: 'CC:CC:CC:CC:CC:CC', busy: true }); // another view's refused request
    assert.equal(btState.controller.busyMac, F.mac);
    assert.equal(btState.controller.prompt.code, '1234');
    push({ kind: 'controller', success: true, action: 'pair', mac: F.mac, devices: [A, F] });
    assert.equal(btState.controller.busyMac, null);
    assert.equal(btState.controller.prompt, null);
    settings.setSettingsView(null);
});

test('re-entry with nothing running — the previous visit\'s found devices and prompt are dropped', async () => {
    globalThis.launcher = stubLauncher({ listBtDevices: async () => ({ ok: true, items: [A] }) });
    Object.assign(btState.controller, { found: [F], busyMac: null, prompt: { type: 'display', code: '1', mac: F.mac } });
    settings.setSettingsView('bt-controller');
    await settings.SETTINGS_VIEWS['bt-controller'].open();
    assert.deepEqual(btState.controller.found, []);
    assert.equal(btState.controller.prompt, null);
    settings.setSettingsView(null);
});

// △ forgets a paired device (settings-bt-forget.js): the 1st arms, the 2nd sends `bt-forget`; the last connected pad is refused.
const { handleBtDeviceInput } = requireRenderer('settings/devices/settings-bt.js');
const { isBtForgetArmed, clearBtForgetArm } = requireRenderer('settings/devices/settings-bt-forget.js');
const B = { mac: 'BB:BB:BB:BB:BB:BB', name: 'Pad B', connected: false };
const padWith = (...pressed) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: 0 })), axes: [0, 0, 0, 0] });
const TRIANGLE = 3;
const gamepad = (index) => ({ index, id: `pad ${index}`, connected: true, mapping: 'standard', buttons: [], axes: [] });
const tap = (kind, button) => { handleBtDeviceInput(padWith(button), kind); handleBtDeviceInput(padWith(), kind); };

function openForgetCase(list, focusIndex, launcher) {
    globalThis.launcher = stubLauncher(launcher);
    Object.assign(btState.controller, { list, found: [], scanning: false, busyMac: null, prompt: null, loading: false, focusIndex, buttonStates: {} });
    settings.setSettingsView('bt-controller');
}

test('forget — the 1st △ only arms the focused device, the 2nd sends bt-forget and makes its row busy', () => {
    const forgot = [];
    openForgetCase([A, B], 1, { btForget: (kind, mac) => forgot.push([kind, mac]) });
    tap('controller', TRIANGLE);
    assert.equal(isBtForgetArmed(B.mac), true);
    assert.deepEqual(forgot, []);
    tap('controller', TRIANGLE);
    assert.deepEqual(forgot, [['controller', B.mac]]);
    assert.equal(isBtForgetArmed(B.mac), false);
    assert.equal(btState.controller.busyMac, B.mac);
    settings.setSettingsView(null);
});

test('forget — the connected controller that is the only pad is refused at once; with a second pad it may go', () => {
    const forgot = [];
    const pads = globalThis.navigator.getGamepads;
    openForgetCase([A, B], 0, { btForget: (kind, mac) => forgot.push([kind, mac]) });
    globalThis.navigator.getGamepads = () => [gamepad(0)];
    tap('controller', TRIANGLE);
    assert.equal(isBtForgetArmed(A.mac), false);
    globalThis.navigator.getGamepads = () => [gamepad(0), gamepad(1)];
    tap('controller', TRIANGLE);
    tap('controller', TRIANGLE);
    assert.deepEqual(forgot, [['controller', A.mac]]);
    globalThis.navigator.getGamepads = pads;
    clearBtForgetArm();
    settings.setSettingsView(null);
});

test('forget — a forgotten main controller sets the main controller back to "any"; another one leaves it', async () => {
    let push = null;
    const setPrefs = [];
    openForgetCase([A, B], 0, {
        onBtDeviceChanged: (cb) => { push = cb; },
        getPref: async () => ({ mac: B.mac.toLowerCase(), name: 'Pad B', type: 'generic' }),
        setPref: (key, value) => setPrefs.push([key, value]),
    });
    wireBtPushes();
    btState.controller.busyMac = A.mac;
    push({ kind: 'controller', success: true, action: 'remove', mac: A.mac, name: A.mac, devices: [B] });
    await flush();
    assert.deepEqual(setPrefs, []);
    assert.equal(btState.controller.busyMac, null);
    assert.deepEqual(btState.controller.list, [B]);
    push({ kind: 'controller', success: true, action: 'remove', mac: B.mac, name: B.mac, devices: [] });
    await flush();
    assert.deepEqual(setPrefs, [['mainController', null]]);
    settings.setSettingsView(null);
});
