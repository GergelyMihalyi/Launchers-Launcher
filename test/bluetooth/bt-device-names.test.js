'use strict';

// lib/bluetooth/bt-device-names.js — user-given BT device names over the bluetoothctl name.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanDeviceName, applyDeviceNames, withDeviceName, BT_DEVICE_NAME_MAX } = require('../../lib/bluetooth/bt-device-names.js');

test('cleanDeviceName — trims, collapses whitespace, drops control characters, caps the length', () => {
    assert.equal(cleanDeviceName('  Left\tpad\n '), 'Left pad');
    assert.equal(cleanDeviceName('a\u0000b'), 'a b');
    assert.equal(cleanDeviceName('x'.repeat(100)).length, BT_DEVICE_NAME_MAX);
    assert.equal(cleanDeviceName(42), '');
    assert.equal(cleanDeviceName(null), '');
});

test('applyDeviceNames — the user name wins (MAC case-insensitive), btName keeps the own name', () => {
    const list = [
        { mac: 'aa:bb:cc:dd:ee:ff', name: 'DualSense', connected: true },
        { mac: '11:22:33:44:55:66', name: 'Xbox Wireless Controller', connected: false },
    ];
    const out = applyDeviceNames(list, { 'AA:BB:CC:DD:EE:FF': 'Left pad', '11:22:33:44:55:66': '   ' });
    assert.deepEqual(out[0], { mac: 'aa:bb:cc:dd:ee:ff', name: 'Left pad', btName: 'DualSense', customName: true, connected: true });
    assert.equal(out[1].name, 'Xbox Wireless Controller'); // a blank stored name does not count
    assert.equal(out[1].customName, false);
    assert.equal(list[0].name, 'DualSense'); // the input is not mutated
    assert.deepEqual(applyDeviceNames(list, null).map((d) => d.name), ['DualSense', 'Xbox Wireless Controller']);
    assert.deepEqual(applyDeviceNames(/** @type {any} */ (null), {}), []);
});

test('withDeviceName — set, overwrite, empty or the own name removes the entry; a new object', () => {
    const start = { 'AA:BB:CC:DD:EE:FF': 'Old' };
    const set = withDeviceName(start, 'aa:bb:cc:dd:ee:ff', ' Left  pad ', 'DualSense');
    assert.deepEqual(set, { 'AA:BB:CC:DD:EE:FF': 'Left pad' });
    assert.deepEqual(start, { 'AA:BB:CC:DD:EE:FF': 'Old' });
    assert.deepEqual(withDeviceName(set, 'AA:BB:CC:DD:EE:FF', '', 'DualSense'), {});
    assert.deepEqual(withDeviceName(set, 'AA:BB:CC:DD:EE:FF', 'DualSense', 'DualSense'), {});
    assert.deepEqual(withDeviceName(['junk'], '11:22:33:44:55:66', 'Pad'), { '11:22:33:44:55:66': 'Pad' });
});
