'use strict';

// lib/bluetooth/bt-info-parse.js — the `bluetoothctl` / `upower -d` parsers, on recorded sample outputs.

const test = require('node:test');
const assert = require('node:assert/strict');
const { btInfoField, parseBattery, parseUpowerBattery, parsePairedMacs } = require('../../lib/bluetooth/bt-info-parse.js');

// --- bluetoothctl info ---
const BT_INFO = `Device AC:80:0A:12:34:56 (public)
	Name: DualSense Wireless Controller
	Icon: input-gaming
	Connected: yes
	Modalias: usb:v054Cp0CE6d0100
	Battery Percentage: 0x5a (90)
`;

test('btInfoField', () => {
    assert.equal(btInfoField(BT_INFO, 'Name'), 'DualSense Wireless Controller');
    assert.equal(btInfoField(BT_INFO, 'Connected'), 'yes');
    assert.equal(btInfoField(BT_INFO, 'Icon'), 'input-gaming');
    assert.equal(btInfoField(BT_INFO, 'No such field'), null);
    assert.equal(btInfoField(null, 'Name'), null);
});

test('parseBattery', () => {
    assert.equal(parseBattery(BT_INFO), 90);
    assert.equal(parseBattery('Name: Foo\nConnected: no\n'), null); // no battery line
    assert.equal(parseBattery('Battery Percentage: 77\n'), 77);     // without parentheses too
});

test('parseUpowerBattery', () => {
    const dump = [
        'Device: /org/freedesktop/UPower/devices/battery_ps_controller_battery_7co66oefo10oa4o39',
        '  native-path:          ps-controller-battery-02:00:00:00:00:b2',
        '  serial:               02:00:00:00:00:b2',
        '  gaming-input',
        '    percentage:          25%',
        '',
        'Device: /org/freedesktop/UPower/devices/gaming_input_dev_02_00_00_00_00_C3',
        '  serial:               02:00:00:00:00:C3',
        '    percentage:          89%',
        '',
        'Device: /org/freedesktop/UPower/devices/battery_hidpp_battery_0',
        '  serial:               0c-96-5c-4f',
        '    percentage:          55% (should be ignored)',
    ].join('\n');
    // UPower sees the DualSense, bluetoothctl does not (no GATT Battery Service over BT)
    assert.equal(parseUpowerBattery(dump, '02:00:00:00:00:B2'), 25);
    // the MAC is separated by : in some places and - in others in the dump - normalized matching
    assert.equal(parseUpowerBattery(dump, '02:00:00:00:00:c3'), 89);
    // unknown MAC / empty input -> null
    assert.equal(parseUpowerBattery(dump, '00:11:22:33:44:55'), null);
    assert.equal(parseUpowerBattery('', '02:00:00:00:00:B2'), null);
    assert.equal(parseUpowerBattery(dump, ''), null);
});

test('parsePairedMacs', () => {
    const out = 'Device AC:80:0A:12:34:56 DualSense Wireless Controller\nDevice 11:22:33:44:55:66 WH-1000XM4\n';
    assert.deepEqual(parsePairedMacs(out), ['AC:80:0A:12:34:56', '11:22:33:44:55:66']);
    assert.deepEqual(parsePairedMacs(''), []);
    // No Bluetooth adapter (a desktop PC): bluetoothctl prints this instead of a device list — it is not a device.
    assert.deepEqual(parsePairedMacs('No default controller available\n'), []);
    assert.deepEqual(parsePairedMacs('Device AC:80:0A:12:34:56\r\n[CHG] Controller default\n'), ['AC:80:0A:12:34:56']);
});
