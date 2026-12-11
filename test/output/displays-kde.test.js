'use strict';

// lib/output/displays-kde.js — the shared `LayoutPlan` → kscreen-doctor arguments (pure).

const test = require('node:test');
const assert = require('node:assert/strict');
const { kscreenArgs } = require('../../lib/output/displays-kde.js');

test('kscreenArgs — the order of the order is the priority, the disable is disabled', () => {
    assert.deepEqual(kscreenArgs({ order: ['HDMI-A-1', 'DP-3'], disable: ['DP-1'] }), [
        'output.HDMI-A-1.enable', 'output.HDMI-A-1.priority.1',
        'output.DP-3.enable', 'output.DP-3.priority.2',
        'output.DP-1.disable',
    ]);
});

test('kscreenArgs — empty disable: does not touch the others', () => {
    assert.deepEqual(kscreenArgs({ order: ['DP-3'], disable: [] }), ['output.DP-3.enable', 'output.DP-3.priority.1']);
});

// The two desktop backends replace each other (lib/output/displays.js `DisplayBackend`): the same methods, no capability check.
test('the KDE and GNOME backends have the same interface; KDE gives no output geometry (the KWin script moves the window)', async () => {
    const kde = require('../../lib/output/displays-kde.js');
    const gnome = require('../../lib/output/displays-gnome.js');
    for (const b of [kde, gnome]) {
        for (const fn of ['listMonitors', 'applyLayout', 'outputGeometry']) assert.equal(typeof b[fn], 'function', fn);
    }
    assert.equal(await kde.outputGeometry('DP-1'), null);
});
