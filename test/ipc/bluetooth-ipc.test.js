'use strict';

// lib/ipc/bluetooth-ipc.js — BT device management + PS-combo pad.

const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeIpcMain, fakeLog } = require('../helpers/ipc.js');
const { registerBluetoothIpc } = require('../../lib/ipc/bluetooth-ipc.js');

test('bluetooth — list in safeList, connect → bt-device-changed, scan error → ok:false, combo-pad error → does not throw', async () => {
    const ipcMain = fakeIpcMain();
    const sent = [];
    registerBluetoothIpc({
        ipcMain, log: fakeLog(), sendToRenderer: (ch, p) => sent.push([ch, p]),
        safeList: async (label, fn) => ({ ok: true, items: await fn() }),
        evdevPads: { resolveComboPad: () => { throw new Error('no evdev'); } },
        config: { get: (k, d) => d, set: () => {} },
        bluetooth: /** @type {any} */ ({
            listBluetoothDevices: async (kind) => [{ kind }],
            performBtAction: async (kind, action, mac) => [{ mac, action }],
            performBtPair: async () => [],
            discoverDevices: async () => { throw new Error('busy'); },
            disconnectGamepads: async () => ['AA'],
        }),
    });
    assert.deepEqual(await ipcMain.invoke('list-bt-devices', 'audio'),
        { ok: true, items: [{ kind: 'audio', btName: undefined, name: undefined, customName: false }] });
    await ipcMain.send('bt-connect', { kind: 'gamepad', mac: 'AA:BB:CC:DD:EE:FF' });
    await ipcMain.send('bt-connect', { kind: 'gamepad', mac: '--help' }); // invalid MAC → dropped
    await ipcMain.send('bt-connect'); // no throw even without a payload
    await ipcMain.send('bt-scan', { kind: 'gamepad' });
    assert.deepEqual(sent, [
        ['bt-device-changed', [{ mac: 'AA:BB:CC:DD:EE:FF', action: 'connect' }]],
        ['bt-scan-result', { kind: 'gamepad', ok: false, found: [] }],
    ]);
    assert.deepEqual(ipcMain.invoke('resolve-combo-pad'), { ok: false, matched: false, mac: null });
});

test('bluetooth — user names: on the list, on the connect push (toast name too), set-bt-device-name stores + answers the named list', async () => {
    const ipcMain = fakeIpcMain();
    const sent = [];
    const store = { btDeviceNames: { 'AA:BB:CC:DD:EE:FF': 'Left pad' } };
    const devices = () => [
        { mac: 'AA:BB:CC:DD:EE:FF', name: 'DualSense', connected: true },
        { mac: '11:22:33:44:55:66', name: 'Xbox', connected: false },
    ];
    registerBluetoothIpc({
        ipcMain, log: fakeLog(), sendToRenderer: (ch, p) => sent.push([ch, p]),
        safeList: async (label, fn) => ({ ok: true, items: await fn() }),
        evdevPads: { resolveComboPad: () => ({ ok: true, matched: false, mac: null }) },
        config: { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; } },
        bluetooth: /** @type {any} */ ({
            listBluetoothDevices: async () => devices(),
            performBtAction: async (kind, action, mac) => ({ kind, success: true, action, mac, name: 'DualSense', devices: devices() }),
            performBtPair: async () => ({}),
            discoverDevices: async () => [],
            disconnectGamepads: async () => [],
        }),
    });
    const listed = await ipcMain.invoke('list-bt-devices', 'controller');
    assert.deepEqual(listed.items.map((d) => [d.name, d.btName, d.customName]), [['Left pad', 'DualSense', true], ['Xbox', 'Xbox', false]]);

    await ipcMain.send('bt-connect', { kind: 'controller', mac: 'AA:BB:CC:DD:EE:FF' });
    assert.equal(sent[0][1].name, 'Left pad');
    assert.equal(sent[0][1].devices[0].name, 'Left pad');

    const renamed = await ipcMain.invoke('set-bt-device-name', { kind: 'controller', mac: '11:22:33:44:55:66', name: ' Right pad ' });
    assert.equal(renamed.ok, true);
    assert.equal(renamed.items[1].name, 'Right pad');
    assert.deepEqual(store.btDeviceNames, { 'AA:BB:CC:DD:EE:FF': 'Left pad', '11:22:33:44:55:66': 'Right pad' });

    // the own name / empty → back to the Bluetooth name
    await ipcMain.invoke('set-bt-device-name', { kind: 'controller', mac: 'AA:BB:CC:DD:EE:FF', name: 'DualSense' });
    await ipcMain.invoke('set-bt-device-name', { kind: 'controller', mac: '11:22:33:44:55:66', name: '' });
    assert.deepEqual(store.btDeviceNames, {});

    assert.deepEqual(await ipcMain.invoke('set-bt-device-name', { kind: 'controller', mac: '--help', name: 'x' }), { ok: false, items: [] });
});

test('bluetooth — pairing: agent questions go out as bt-pair-request, bt-pair-respond reaches the live session; one pairing at a time', async () => {
    const ipcMain = fakeIpcMain();
    const sent = [];
    const log = fakeLog();
    const answers = [];
    let finishPair;
    registerBluetoothIpc({
        ipcMain, log, sendToRenderer: (ch, p) => sent.push([ch, p]),
        safeList: async (label, fn) => ({ ok: true, items: await fn() }),
        evdevPads: { resolveComboPad: () => ({ ok: true, matched: false, mac: null }) },
        config: { get: (k, d) => d, set: () => {} },
        bluetooth: /** @type {any} */ ({
            listBluetoothDevices: async () => [],
            performBtAction: async () => ({}),
            discoverDevices: async () => [],
            disconnectGamepads: async () => [],
            performBtPair: (kind, mac, l, { onSession, onRequest }) => new Promise((resolve) => {
                onSession({ mac: mac.toUpperCase(), respond: (a) => { answers.push(a); return true; } });
                onRequest({ type: 'pin' });
                finishPair = () => resolve({ kind, success: true, action: 'pair', mac, name: 'Pad', devices: [] });
            }),
        }),
    });
    const running = ipcMain.send('bt-pair', { kind: 'controller', mac: 'aa:bb:cc:dd:ee:ff' });
    assert.deepEqual(sent[0], ['bt-pair-request', { kind: 'controller', mac: 'aa:bb:cc:dd:ee:ff', type: 'pin', code: null }]);

    await ipcMain.send('bt-pair', { kind: 'headset', mac: '11:22:33:44:55:66' }); // a second pairing meanwhile: refused…
    assert.ok(log.lines.some((l) => /already running/.test(l)));
    // …with a failure push, so the asking view's busy row is released
    assert.deepEqual(sent.at(-1), ['bt-device-changed', { kind: 'headset', success: false, action: 'pair', mac: '11:22:33:44:55:66', busy: true }]);

    ipcMain.send('bt-pair-respond', { mac: 'AA:BB:CC:DD:EE:FF', accept: true, value: '0000' });
    ipcMain.send('bt-pair-respond', { mac: '11:22:33:44:55:66', accept: true, value: '1' }); // not the pairing device
    ipcMain.send('bt-pair-respond', { mac: 'AA:BB:CC:DD:EE:FF', accept: 'yes', value: 1234 }); // only a real true; a non-string value → ''
    assert.deepEqual(answers, [{ accept: true, value: '0000' }, { accept: false, value: '' }]);

    finishPair();
    await running;
    assert.equal(sent.at(-1)[0], 'bt-device-changed');
    ipcMain.send('bt-pair-respond', { mac: 'AA:BB:CC:DD:EE:FF', accept: true, value: '0000' }); // after the end: dropped
    assert.equal(answers.length, 2);
});

test('bluetooth — bt-forget runs `remove` and pushes the result (the toast name from the renderer\'s list); an invalid MAC is dropped', async () => {
    const ipcMain = fakeIpcMain();
    const sent = [];
    const calls = [];
    const log = fakeLog();
    registerBluetoothIpc({
        ipcMain, log, sendToRenderer: (ch, p) => sent.push([ch, p]),
        safeList: async (label, fn) => ({ ok: true, items: await fn() }),
        evdevPads: { resolveComboPad: () => ({ ok: true, matched: false, mac: null }) },
        config: { get: (k, d) => d, set: () => {} },
        bluetooth: /** @type {any} */ ({
            listBluetoothDevices: async () => [],
            performBtAction: async (kind, action, mac) => {
                calls.push([kind, action, mac]);
                return { kind, success: true, action, mac, name: mac, devices: [] };
            },
            performBtPair: async () => ({}),
            discoverDevices: async () => [],
            disconnectGamepads: async () => [],
        }),
    });
    await ipcMain.send('bt-forget', { kind: 'headset', mac: 'AA:BB:CC:DD:EE:FF' });
    await ipcMain.send('bt-forget', { kind: 'headset', mac: '--help' });
    await ipcMain.send('bt-forget');
    assert.deepEqual(calls, [['headset', 'remove', 'AA:BB:CC:DD:EE:FF']]);
    assert.deepEqual(sent, [['bt-device-changed', { kind: 'headset', success: true, action: 'remove', mac: 'AA:BB:CC:DD:EE:FF', name: 'AA:BB:CC:DD:EE:FF', devices: [] }]]);
    assert.ok(log.lines.some((l) => /BT device forgotten \(AA:BB:CC:DD:EE:FF\)/.test(l)));
});
