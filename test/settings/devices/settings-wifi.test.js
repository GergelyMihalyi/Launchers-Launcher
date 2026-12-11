'use strict';

// renderer/settings/devices/settings-wifi.js — the pure helpers: the focus follows the NETWORK across the re-sorted reload (after a switch the
// focus used to stay on the old, now "saved" network, and the next ✕ switched back).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../../helpers/renderer-env.js');

const { wifiNavRows, wifiState, wifiRowKey, wifiFocusIndex } = requireRenderer('settings/devices/settings-wifi.js');

const net = (ssid, active = false) => ({ ssid, signal: 80, active, saved: true });

test('wifiFocusIndex — after a switch the focus stays on the selected network (in the reordered list)', () => {
    Object.assign(wifiState, { device: true, radio: true, scanning: false, refreshing: false, items: [net('MB_5GHz', true), net('MB')] });
    const before = wifiNavRows();
    const key = wifiRowKey(before[1]); // MB focused
    assert.equal(key, 'net:MB');
    wifiState.items = [net('MB', true), net('MB_5GHz')]; // MB is active now → first
    assert.equal(wifiFocusIndex(wifiNavRows(), key, 1), 0);
});

test('wifiFocusIndex — a vanished row → the old index clamped into the list; the non-network rows can be tracked too', () => {
    Object.assign(wifiState, { device: true, radio: true, scanning: false, refreshing: false, items: [net('A'), net('B')] });
    const rows = wifiNavRows(); // A, B, hidden, rescan
    assert.equal(wifiFocusIndex(rows, 'net:Gone', 9), rows.length - 1);
    assert.equal(wifiFocusIndex(rows, 'rescan', 0), 3);
    assert.equal(wifiFocusIndex([], null, 3), 0);
});

test('wifiNavRows — during a background refresh there is no "Rescan" row, during a blocking scan only the networks', () => {
    Object.assign(wifiState, { device: true, radio: true, items: [net('A')], scanning: false, refreshing: true });
    assert.deepEqual(wifiNavRows().map((r) => r.type), ['net', 'hidden']);
    Object.assign(wifiState, { scanning: true, refreshing: false });
    assert.deepEqual(wifiNavRows().map((r) => r.type), ['net']);
});

// The view driven by pad frames against the real modules (settings.js underneath).
const { stubLauncher } = require('../../helpers/renderer-env.js');
const settings = requireRenderer('settings/settings.js');
const { connectWifiNetwork } = requireRenderer('settings/devices/settings-wifi-connect.js');
const { BTN } = requireRenderer('controller/controller-edge.js');

const pad = (...keys) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: keys.includes(i), value: 0 })), axes: [0, 0, 0, 0] });
const flush = () => new Promise((r) => setImmediate(r));
const view = settings.SETTINGS_VIEWS.wifi;
const tap = (btn) => { view.handle(pad()); view.handle(pad(btn)); view.handle(pad()); };

async function openWifi(launcher) {
    globalThis.launcher = stubLauncher({ listWifi: async () => ({ ok: true, items: [net('Home', true), net('Cafe')] }), ...launcher });
    settings.setSettingsView('wifi');
    view.open();
    await flush();
    await flush();
}

test('forget △ — ▲▼, ○ and re-entering drop the armed △ (a later △ only arms again)', async () => {
    const forgotten = [];
    await openWifi({ forgetWifi: async (ssid) => { forgotten.push(ssid); return { ok: true }; } });
    tap(BTN.triangle); // Home armed
    tap(BTN.down);
    tap(BTN.up);
    tap(BTN.triangle);
    assert.deepEqual(forgotten, []);
    tap(BTN.circle); // back to the item list
    settings.setSettingsView('wifi');
    view.open();
    await flush();
    await flush();
    tap(BTN.triangle);
    assert.deepEqual(forgotten, []);
    tap(BTN.triangle); // the second △ in a row forgets
    assert.deepEqual(forgotten, ['Home']);
    settings.setSettingsView(null);
});

test('a connect still running when the view is re-entered — the list stays busy, a second connect is refused until it answers', async () => {
    const calls = [];
    let answerA;
    await openWifi({
        connectWifi: (ssid) => { calls.push(ssid); return ssid === 'Cafe' ? new Promise((res) => { answerA = res; }) : Promise.resolve({ ok: true }); },
    });
    connectWifiNetwork(net('Cafe'), null);
    tap(BTN.circle); // ○ leaves, the connect goes on
    settings.setSettingsView('wifi');
    view.open();
    await flush();
    await flush();
    assert.equal(wifiState.busySsid, 'Cafe');
    await connectWifiNetwork(net('Other'), null);
    assert.deepEqual(calls, ['Cafe']);
    answerA({ ok: true });
    await flush();
    assert.equal(wifiState.busySsid, null);
    settings.setSettingsView(null);
});
