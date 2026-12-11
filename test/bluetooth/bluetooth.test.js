'use strict';

// lib/bluetooth/bluetooth.js — the device discovery started from the UI: its BlueZ-list filter and the `isDiscoverCandidate` helper of
// the `bluetoothctl` fallback (the scan itself and `performBtPair` call a live `bluetoothctl` — not testable in the sandbox).

const test = require('node:test');
const assert = require('node:assert/strict');
const bt = require('../../lib/bluetooth/bluetooth.js');

const controllerInfo = 'Device AA:BB\n\tName: Xbox Wireless Controller\n\tPaired: no\n\tIcon: input-gaming\n';
const headsetInfo = 'Device CC:DD\n\tName: WH-1000XM4\n\tPaired: no\n\tIcon: audio-headset\n';
const pairedInfo = 'Device EE:FF\n\tName: Old Pad\n\tPaired: yes\n\tIcon: input-gaming\n';
const phoneInfo = 'Device 11:22\n\tName: Pixel\n\tPaired: no\n\tIcon: phone\n';

test('isDiscoverCandidate — controller kind: only input-gaming + Paired: no', () => {
    const paired = new Set();
    assert.equal(bt.isDiscoverCandidate('controller', 'AA:BB', controllerInfo, paired), true);
    assert.equal(bt.isDiscoverCandidate('controller', 'EE:FF', pairedInfo, paired), false); // Paired: yes
    assert.equal(bt.isDiscoverCandidate('controller', '11:22', phoneInfo, paired), false);  // wrong Icon
    assert.equal(bt.isDiscoverCandidate('controller', 'CC:DD', headsetInfo, paired), false); // headphones
});

test('isDiscoverCandidate — headset kind: audio-* accepted', () => {
    const paired = new Set();
    assert.equal(bt.isDiscoverCandidate('headset', 'CC:DD', headsetInfo, paired), true);
    assert.equal(bt.isDiscoverCandidate('headset', 'AA:BB', controllerInfo, paired), false);
});

test('isDiscoverCandidate — an already paired MAC drops out', () => {
    const paired = new Set(['AA:BB']);
    assert.equal(bt.isDiscoverCandidate('controller', 'AA:BB', controllerInfo, paired), false);
});

test('isDiscoverCandidate — missing info / unknown kind → false', () => {
    assert.equal(bt.isDiscoverCandidate('controller', 'AA:BB', null, new Set()), false);
    assert.equal(bt.isDiscoverCandidate('no-such', 'AA:BB', controllerInfo, new Set()), false);
});

test('DISCOVER_ICONS — both kinds defined', () => {
    assert.ok(bt.DISCOVER_ICONS.controller.includes('input-gaming'));
    assert.ok(bt.DISCOVER_ICONS.headset.includes('audio-headset'));
});

test('isNoAdapterOutput — "no adapter" is a legitimately empty paired list, not a format change', () => {
    const { checkParsed, resetFormatDrift, getFormatDrift } = require('../../lib/host-deps/format-drift.js');
    resetFormatDrift();
    assert.equal(bt.isNoAdapterOutput('No default controller available\n'), true);
    assert.equal(bt.isNoAdapterOutput('Device 02:00:00:00:00:01 Device-1\n'), false);
    assert.equal(bt.isNoAdapterOutput('Something new and unparsable\n'), false);
    // The same call shape as listPairedDevices(): no warning for the no-adapter line, a warning for an unknown output.
    assert.equal(checkParsed('bluetoothctl-paired', 'No default controller available\n', 0, { emptyIsNormal: bt.isNoAdapterOutput }), false);
    assert.equal(checkParsed('bluetoothctl-paired', 'Gerät 02:00:00:00:00:01 X\n', 0, { emptyIsNormal: bt.isNoAdapterOutput }), true);
    assert.deepEqual(getFormatDrift().map((d) => d.probe), ['bluetoothctl-paired']);
    resetFormatDrift();
});

// listBluetoothDevices — the busctl path, its bluetoothctl fallback and the battery gap filling, with every source injected.
const PAD = '02:00:00:00:00:01';
const bluezPad = (props = {}) => ({
    mac: PAD, name: 'DualSense Wireless Controller', icon: 'input-gaming', paired: true, connected: true,
    modalias: 'usb:v054Cp0CE6d0100', battery: null, ...props,
});
const BLUEZ = [
    bluezPad(),
    { mac: '02:00:00:00:00:02', name: null, icon: 'input-gaming', paired: true, connected: false, modalias: 'usb:v045Ep0B13d0509', battery: 50 },
    { mac: '02:00:00:00:00:03', name: 'WH-1000XM4', icon: 'audio-headset', paired: true, connected: true, modalias: null, battery: 80 },
    { mac: '02:00:00:00:00:04', name: 'Stranger pad', icon: 'input-gaming', paired: false, connected: false, modalias: null, battery: null },
];
// The same devices as `bluetoothctl devices Paired` + `info` would print them.
const CTL = [
    { mac: PAD, info: `Device ${PAD} (public)\n\tName: DualSense Wireless Controller\n\tIcon: input-gaming\n\tPaired: yes\n\tConnected: yes\n\tModalias: usb:v054Cp0CE6d0100\n` },
    { mac: '02:00:00:00:00:02', info: 'Device 02:00:00:00:00:02 (public)\n\tAlias: 02-00-00-00-00-02\n\tIcon: input-gaming\n\tPaired: yes\n\tConnected: no\n\tModalias: usb:v045Ep0B13d0509\n\tBattery Percentage: 0x32 (50)\n' },
    { mac: '02:00:00:00:00:03', info: 'Device 02:00:00:00:00:03 (public)\n\tName: WH-1000XM4\n\tIcon: audio-headset\n\tPaired: yes\n\tConnected: yes\n\tBattery Percentage: 0x50 (80)\n' },
];
const noSupplies = async () => new Map();
const failBluez = async () => { throw new Error('busctl: not found'); };

test('listBluetoothDevices — busctl path: paired devices of the kind, the bluetoothctl-identical shape', async () => {
    const deps = { bluez: async () => BLUEZ, bluetoothctl: async () => assert.fail('no fallback'), supplies: noSupplies, upower: async () => null };
    assert.deepEqual(await bt.listBluetoothDevices('controller', deps), [
        { mac: PAD, name: 'DualSense Wireless Controller', connected: true, type: 'dualsense', battery: null },
        { mac: '02:00:00:00:00:02', name: '02:00:00:00:00:02', connected: false, type: 'xbox', battery: null }, // not connected → no battery
    ]);
    assert.deepEqual(await bt.listBluetoothDevices('headset', deps), [{ mac: '02:00:00:00:00:03', name: 'WH-1000XM4', connected: true }]);
    assert.deepEqual(await bt.listBluetoothDevices('no-such', deps), []);
});

test('listBluetoothDevices — every icon the search offers for a kind is listed once paired (headphones, speaker), on both paths', async () => {
    for (const [kind, icons] of Object.entries(bt.DISCOVER_ICONS)) {
        const devs = icons.map((icon, i) => ({ mac: `02:00:00:00:01:0${i}`, name: icon, icon }));
        const deps = {
            bluez: async () => devs.map((d) => ({ ...d, paired: true, connected: false, modalias: null, battery: null })),
            supplies: noSupplies, upower: async () => null,
        };
        assert.deepEqual((await bt.listBluetoothDevices(kind, deps)).map((d) => d.name), icons, kind);
        const ctl = devs.map((d) => ({ mac: d.mac, info: `Device ${d.mac} (public)\n\tName: ${d.name}\n\tIcon: ${d.icon}\n\tPaired: yes\n\tConnected: no\n` }));
        const slow = await bt.listBluetoothDevices(kind, { ...deps, bluez: failBluez, bluetoothctl: async () => ctl });
        assert.deepEqual(slow.map((d) => d.name), icons, `${kind} (bluetoothctl)`);
    }
});

test('listBluetoothDevices — busctl fails → the bluetoothctl path gives the same list', async () => {
    for (const kind of ['controller', 'headset']) {
        const fast = await bt.listBluetoothDevices(kind, { bluez: async () => BLUEZ, supplies: noSupplies, upower: async () => null });
        const slow = await bt.listBluetoothDevices(kind, { bluez: failBluez, bluetoothctl: async () => CTL, supplies: noSupplies, upower: async () => null });
        assert.deepEqual(slow, fast, kind);
    }
});

test('listBluetoothDevices — battery: BlueZ first, then the kernel power_supply, UPower only where sysfs cannot answer', async () => {
    const asked = { supplies: [], upower: 0 };
    const upowerDump = `Device: /org/freedesktop/UPower/devices/battery_ps_controller_battery_02o00o00o00o00o01\n  serial: ${PAD.toLowerCase()}\n  percentage: 42%\n`;
    const run = (supplyMap, bluez = BLUEZ) => bt.listBluetoothDevices('controller', {
        bluez: async () => bluez,
        supplies: async (macs) => { asked.supplies.push(macs); return supplyMap; },
        upower: async () => { asked.upower++; return upowerDump; },
    });
    // the pad's supply has a capacity → no UPower
    let list = await run(new Map([[PAD, { capacity: 75 }]]));
    assert.equal(list[0].battery, 75);
    assert.deepEqual(asked, { supplies: [[PAD]], upower: 0 });
    // no supply at all → UPower could not know either: no call, no battery
    list = await run(new Map());
    assert.equal(list[0].battery, null);
    assert.equal(asked.upower, 0);
    // a supply without a capacity number → UPower decides
    list = await run(new Map([[PAD, { capacity: null }]]));
    assert.equal(list[0].battery, 42);
    assert.equal(asked.upower, 1);
    // unreadable sysfs → UPower as before
    list = await run(null);
    assert.equal(list[0].battery, 42);
    assert.equal(asked.upower, 2);
    // BlueZ already has the battery (Battery1) / nothing connected → neither sysfs nor UPower is asked
    asked.supplies = [];
    list = await run(new Map(), [bluezPad({ battery: 64 })]);
    assert.equal(list[0].battery, 64);
    await run(new Map(), [bluezPad({ connected: false })]);
    assert.deepEqual(asked, { supplies: [], upower: 2 });
});

test('discoverDevices — from ONE BlueZ list: the not-yet-paired devices of the kind\'s icons; a failing list falls back', async () => {
    const dev = (mac, icon, paired = false) => ({ mac, name: mac === 'AA' ? 'Pad' : null, icon, paired, connected: false, modalias: null, battery: null });
    const bluez = async () => [dev('AA', 'input-gaming'), dev('BB', 'input-gaming', true), dev('CC', 'audio-headset'), dev('DD', 'phone')];
    assert.deepEqual(await bt.discoverDevices('controller', null, { bluez, scan: false }), [{ mac: 'AA', name: 'Pad', icon: 'input-gaming' }]);
    assert.deepEqual(await bt.discoverDevices('headset', null, { bluez, scan: false }), [{ mac: 'CC', name: 'CC', icon: 'audio-headset' }]);
    assert.deepEqual(await bt.discoverDevices('mouse', null, { bluez, scan: false }), []);
});
