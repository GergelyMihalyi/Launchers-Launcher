'use strict';

// lib/bluetooth/bluez-objects.js — the BlueZ `GetManagedObjects` parser (on the recorded busctl output + synthetic edge cases) and the
// thin `busctl` call with a fake runner: every failure THROWS (the caller falls back to bluetoothctl), never an empty list.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseBluezObjects, parseBluezOutput, listBluezDevices, BUSCTL_ARGS } = require('../../lib/bluetooth/bluez-objects.js');
const { resetFormatDrift, getFormatDrift } = require('../../lib/host-deps/format-drift.js');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'host-output', 'bluez-objects', 'fedora-45-kde.txt');

const v = (type, data) => ({ type, data });
const device = (mac, props = {}) => ({
    'org.freedesktop.DBus.Introspectable': {},
    'org.bluez.Device1': {
        Address: v('s', mac), Name: v('s', 'Pad ' + mac.slice(-2)), Icon: v('s', 'input-gaming'),
        Paired: v('b', true), Connected: v('b', false), Modalias: v('s', 'usb:v054Cp0CE6d0100'), ...props,
    },
});
const objects = (map) => ({ type: 'a{oa{sa{sv}}}', data: [{ '/org/bluez': { 'org.bluez.AgentManager1': {} }, ...map }] });

test('the recorded busctl output (Fedora 45 KDE): every device with its address, icon, paired / connected state and modalias', () => {
    const { objectCount, devices } = parseBluezOutput(fs.readFileSync(FIXTURE, 'utf8'));
    assert.equal(objectCount, 11); // /org/bluez + the adapter + 9 devices
    assert.equal(devices.length, 9);
    const pad = devices[0];
    assert.deepEqual(pad, {
        mac: '02:00:00:00:00:02', name: 'Device-2', icon: 'input-gaming', paired: true, connected: true,
        modalias: 'usb:v054Cp09CCd0100', battery: null, // a DualShock 4 over BT: no Battery1 — its battery is in sysfs
    });
    assert.ok(devices.every((d) => /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(d.mac) && d.paired));
    assert.ok(devices.some((d) => d.icon === 'audio-headset'));
});

test('Battery1.Percentage → battery; a missing Name → null; a second adapter\'s copy of the same MAC is dropped', () => {
    const json = objects({
        '/org/bluez/hci0': { 'org.bluez.Adapter1': { Address: v('s', '02:00:00:00:00:FF') } },
        '/org/bluez/hci0/dev_02_00_00_00_00_01': {
            ...device('02:00:00:00:00:01', { Connected: v('b', true) }),
            'org.bluez.Battery1': { Percentage: v('y', 64), Source: v('s', 'GATT Battery Service') },
        },
        '/org/bluez/hci0/dev_02_00_00_00_00_02': device('02:00:00:00:00:02', { Name: undefined, Paired: v('b', false) }),
        '/org/bluez/hci1/dev_02_00_00_00_00_01': device('02:00:00:00:00:01'),
        '/org/bluez/hci0/dev_02_00_00_00_00_01/sep1': { 'org.bluez.MediaEndpoint1': {} },
    });
    const { objectCount, devices } = parseBluezObjects(json);
    assert.equal(objectCount, 6);
    assert.deepEqual(devices.map((d) => [d.mac, d.name, d.paired, d.connected, d.battery]), [
        ['02:00:00:00:00:01', 'Pad 01', true, true, 64],
        ['02:00:00:00:00:02', null, false, false, null],
    ]);
});

test('malformed values: a device without a valid Address is skipped, an out-of-range battery is null', () => {
    const json = objects({
        '/a': device('not-a-mac'),
        '/b': { 'org.bluez.Device1': { Name: v('s', 'x') } },
        '/c': { ...device('02:00:00:00:00:03'), 'org.bluez.Battery1': { Percentage: v('y', 300) } },
    });
    assert.deepEqual(parseBluezObjects(json).devices.map((d) => [d.mac, d.battery]), [['02:00:00:00:00:03', null]]);
});

test('never throws: an unexpected structure, non-JSON text or an object map without any BlueZ object parses to nothing', () => {
    const none = { objectCount: 0, devices: [] };
    for (const json of [null, 0, 'x', [], {}, { type: 's', data: ['x'] }, { data: [[]] }, { data: [null] }, { data: [{ '/x': { 'org.example.Foo': {} } }] }]) {
        assert.deepEqual(parseBluezObjects(json), none, JSON.stringify(json));
    }
    for (const text of ['', '  \n', 'Call failed: The name org.bluez was not provided by any .service files', '{"type":"a{oa{sa{sv}}}","data":[{"/org/bl']) {
        assert.deepEqual(parseBluezOutput(text), none, text);
    }
});

test('listBluezDevices: the system-bus call with LC_ALL=C and a timeout → the devices', async () => {
    const calls = [];
    const run = async (cmd, args, opts) => {
        calls.push({ cmd, args, opts });
        return { stdout: JSON.stringify(objects({ '/org/bluez/hci0/dev_02_00_00_00_00_01': device('02:00:00:00:00:01') })), stderr: '' };
    };
    const list = await listBluezDevices(/** @type {any} */ (run));
    assert.deepEqual(list.map((d) => d.mac), ['02:00:00:00:00:01']);
    assert.equal(calls[0].cmd, 'busctl');
    assert.deepEqual(calls[0].args, BUSCTL_ARGS);
    assert.ok(!calls[0].args.includes('--user'), 'BlueZ is on the SYSTEM bus');
    assert.equal(calls[0].opts.env.LC_ALL, 'C');
    assert.ok(calls[0].opts.timeout > 0);
});

test('listBluezDevices: a failing busctl or an unparsable output throws (→ the bluetoothctl fallback), the latter with a format alarm', async () => {
    resetFormatDrift();
    await assert.rejects(listBluezDevices(/** @type {any} */ (async () => { throw new Error('Call failed: org.bluez not provided'); })));
    assert.deepEqual(getFormatDrift(), []); // BlueZ not running is not a format change
    await assert.rejects(listBluezDevices(/** @type {any} */ (async () => ({ stdout: 'a{oa{sa{sv}}} 3 "/org/bluez" …', stderr: '' }))));
    await assert.rejects(listBluezDevices(/** @type {any} */ (async () => ({ stdout: '{"type":"x","data":[{}]}', stderr: '' }))));
    assert.deepEqual(getFormatDrift().map((d) => d.probe), ['bluez-objects']);
    resetFormatDrift();
    await assert.rejects(listBluezDevices(/** @type {any} */ (async () => ({ stdout: '', stderr: '' }))));
    assert.deepEqual(getFormatDrift(), []); // empty output: no alarm, still the fallback
});

test('listBluezDevices: BlueZ not on the system bus (no adapter, not installed) → no devices, no bluetoothctl fallback', async () => {
    const absent = (stderr) => async () => { throw Object.assign(new Error('Command failed: busctl'), { code: 1, stderr }); };
    const answers = [
        'Call failed: The name org.bluez was not provided by any .service files',
        'Call failed: org.freedesktop.DBus.Error.ServiceUnknown',
        'Call failed: Failed to activate service \'org.bluez\': timed out',
    ];
    for (const stderr of answers) assert.deepEqual(await listBluezDevices(/** @type {any} */ (absent(stderr))), [], stderr);
    await assert.rejects(listBluezDevices(/** @type {any} */ (absent('Failed to connect to bus: No such file or directory'))));
});
