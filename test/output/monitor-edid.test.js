'use strict';

// lib/output/monitor-edid.js — the EDID monitor name of a connector (the key that ties an HDMI/DP sink to its monitor), on synthetic EDIDs
// in a fake sysfs folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('../helpers/fs.js');
const { edidMonitorName, drmConnectorNames, connectorMonitorName } = require('../../lib/output/monitor-edid.js');

// An EDID base block with a serial descriptor (0xFF) first and the monitor name descriptor (0xFC) second, as real monitors often have.
function edid(name) {
    const b = Buffer.alloc(128);
    b.set([0, 0, 0, 0xff, 0], 54);
    b.write('123456789\n   ', 59, 'latin1');
    if (name !== null) {
        b.set([0, 0, 0, 0xfc, 0], 72);
        b.write(`${name}\n`.padEnd(13, ' '), 77, 'latin1');
    }
    return b;
}

test('edidMonitorName — the 0xFC descriptor, wherever it sits; none / a short block → null', () => {
    assert.equal(edidMonitorName(edid('SAMSUNG')), 'SAMSUNG');
    assert.equal(edidMonitorName(edid('LG TV SSCR2')), 'LG TV SSCR2');
    assert.equal(edidMonitorName(edid(null)), null);
    assert.equal(edidMonitorName(Buffer.alloc(0)), null);
    assert.equal(edidMonitorName(null), null);
});

test('drmConnectorNames — Mutter\'s "HDMI-1" also stands for the kernel\'s "HDMI-A-1"; other names as they are', () => {
    assert.deepEqual(drmConnectorNames('HDMI-1'), ['HDMI-1', 'HDMI-A-1']);
    assert.deepEqual(drmConnectorNames('HDMI-A-1'), ['HDMI-A-1']);
    assert.deepEqual(drmConnectorNames('DP-3'), ['DP-3']);
});

test('connectorMonitorName — reads the connector\'s EDID from any card; unknown connector / no sysfs → null', async () => {
    const drm = tmpDir();
    for (const [dir, name] of [['card1-DP-3', 'LG TV SSCR2'], ['card1-HDMI-A-1', 'SAMSUNG'], ['card0-DP-1', null]]) {
        fs.mkdirSync(path.join(drm, dir));
        fs.writeFileSync(path.join(drm, dir, 'edid'), edid(name));
    }
    fs.mkdirSync(path.join(drm, 'card1-DP-2')); // disconnected: no EDID file
    assert.equal(await connectorMonitorName('DP-3', { drmDir: drm }), 'LG TV SSCR2');
    assert.equal(await connectorMonitorName('HDMI-1', { drmDir: drm }), 'SAMSUNG');
    assert.equal(await connectorMonitorName('DP-1', { drmDir: drm }), null);
    assert.equal(await connectorMonitorName('DP-2', { drmDir: drm }), null);
    assert.equal(await connectorMonitorName('DP-9', { drmDir: drm }), null);
    assert.equal(await connectorMonitorName('DP-3', { drmDir: path.join(drm, 'missing') }), null);
});
