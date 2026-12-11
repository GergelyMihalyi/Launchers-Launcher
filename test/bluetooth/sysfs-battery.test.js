'use strict';

// lib/bluetooth/sysfs-battery.js — a BT device's battery from a temp `power_supply` class tree (the layout measured on the machine:
// `ps-controller-battery-<mac>/capacity` + `device/uevent` with `HID_UNIQ` = the pad, `HID_PHYS` = the host adapter).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('../helpers/fs.js');
const { readSupplyBatteries, supplyMatchesMac, parseCapacity } = require('../../lib/bluetooth/sysfs-battery.js');

const PAD = '02:00:00:00:00:A1';
const ADAPTER = '02:00:00:00:00:FF';

function supplyTree() {
    const root = tmpDir('power-supply-');
    const add = (name, { capacity, uevent }) => {
        const dir = path.join(root, name);
        fs.mkdirSync(path.join(dir, 'device'), { recursive: true });
        if (capacity != null) fs.writeFileSync(path.join(dir, 'capacity'), `${capacity}\n`);
        if (uevent) fs.writeFileSync(path.join(dir, 'device', 'uevent'), uevent);
    };
    add('hidpp_battery_0', { capacity: 40, uevent: 'DRIVER=logitech-hidpp-device\nHID_UNIQ=0c-96-5c-4f\n' });
    add(`ps-controller-battery-${PAD.toLowerCase()}`, { capacity: 75, uevent: `DRIVER=playstation\nHID_PHYS=${ADAPTER.toLowerCase()}\nHID_UNIQ=${PAD.toLowerCase()}\n` });
    add('some_vendor_battery', { capacity: 30, uevent: `DRIVER=x\nHID_PHYS=${ADAPTER.toLowerCase()}\nHID_UNIQ=02:00:00:00:00:b2\n` });
    add('hid-02:00:00:00:00:c3-battery', { uevent: 'DRIVER=hid-generic\n' }); // capacity_level only
    return root;
}

test('supplyMatchesMac: the MAC in the supply name or the HID_UNIQ — never the adapter\'s HID_PHYS', () => {
    assert.equal(supplyMatchesMac('ps-controller-battery-02:00:00:00:00:a1', null, PAD), true);
    assert.equal(supplyMatchesMac('sony_controller_battery_02:00:00:00:00:a1', null, PAD.toLowerCase()), true);
    assert.equal(supplyMatchesMac('xyz_battery', 'HID_UNIQ=02:00:00:00:00:a1\n', PAD), true);
    assert.equal(supplyMatchesMac('xyz_battery', `HID_PHYS=${PAD}\nHID_UNIQ=\n`, PAD), false);
    assert.equal(supplyMatchesMac('BAT0', null, PAD), false);
    assert.equal(supplyMatchesMac('ps-controller-battery-', null, ''), false);
});

test('parseCapacity: 0..100 integers only', () => {
    assert.equal(parseCapacity('75\n'), 75);
    assert.equal(parseCapacity('0'), 0);
    assert.equal(parseCapacity('101'), null);
    assert.equal(parseCapacity('Normal'), null);
    assert.equal(parseCapacity(null), null);
});

test('readSupplyBatteries: by name, by HID_UNIQ, a supply without capacity → null, no supply → no entry', async () => {
    const root = supplyTree();
    const res = await readSupplyBatteries([PAD, '02:00:00:00:00:B2', '02:00:00:00:00:C3', '02:00:00:00:00:D4'], root);
    assert.deepEqual([...res.entries()], [
        [PAD, { capacity: 75 }],
        ['02:00:00:00:00:B2', { capacity: 30 }],
        ['02:00:00:00:00:C3', { capacity: null }],
    ]);
});

test('readSupplyBatteries: an unreadable class directory → null (unknown, not "no battery")', async () => {
    assert.equal(await readSupplyBatteries([PAD], path.join(tmpDir('power-supply-'), 'missing')), null);
});
