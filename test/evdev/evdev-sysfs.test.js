'use strict';

// lib/evdev/evdev-sysfs.js — the gamepad-class input devices of a temp sysfs tree.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers/fs.js');
const { listGamepadInputs } = require('../../lib/evdev/evdev-sysfs.js');

// DualSense key capabilities measured on the machine (input39).
const DUALSENSE_CAPS = '7fdb000000000000 0 0 0 0';

test('listGamepadInputs: only the gamepad class, with / without MAC', () => {
    const root = tmpDir('evdev-sysfs-');
    const sys = path.join(root, 'sys');
    const dev = path.join(root, 'dev');
    const add = (n, { caps, uniq, name, event }) => {
        const d = path.join(sys, n);
        fs.mkdirSync(path.join(d, 'capabilities'), { recursive: true });
        fs.writeFileSync(path.join(d, 'capabilities', 'key'), caps + '\n');
        if (uniq != null) fs.writeFileSync(path.join(d, 'uniq'), uniq + '\n');
        fs.writeFileSync(path.join(d, 'name'), name + '\n');
        fs.mkdirSync(path.join(d, event));
    };
    add('input39', { caps: DUALSENSE_CAPS, uniq: '02:00:00:00:00:a1', name: 'DualSense Wireless Controller', event: 'event20' });
    add('input40', { caps: '0', uniq: '02:00:00:00:00:a1', name: 'DualSense Wireless Controller Motion Sensors', event: 'event27' });
    add('input3', { caps: '1000 0 0', uniq: '000000000000', name: 'Headset', event: 'event3' });
    add('input50', { caps: DUALSENSE_CAPS, uniq: '', name: 'Generic USB Pad', event: 'event30' });
    fs.writeFileSync(path.join(sys, 'notinput'), '');

    const list = listGamepadInputs(sys, dev).sort((x, y) => x.eventPath.localeCompare(y.eventPath));
    assert.deepEqual(list, [
        { eventPath: path.join(dev, 'event20'), mac: '02:00:00:00:00:A1', name: 'DualSense Wireless Controller' },
        { eventPath: path.join(dev, 'event30'), mac: null, name: 'Generic USB Pad' },
    ]);
    assert.deepEqual(listGamepadInputs(path.join(root, 'missing'), dev), []);
});
