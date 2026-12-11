'use strict';

// lib/output/monitor-parse.js — the `kscreen-doctor -j` parser, on a recorded sample.

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMonitors } = require('../../lib/output/monitor-parse.js');

// --- kscreen-doctor -j ---
const KSCREEN = {
    outputs: [
        {
            name: 'DP-3', connected: true, enabled: true, priority: 1, currentModeId: 'm1',
            modes: [{ id: 'm1', refreshRate: 143.99999, size: { width: 2560, height: 1080 } }],
        },
        { name: 'DP-2', connected: false, enabled: false, priority: 0, modes: [] },
        {
            name: 'DP-1', connected: true, enabled: false, priority: 0, currentModeId: 'x',
            modes: [{ id: 'y', size: { width: 3840, height: 2160 } }],
        },
    ],
};

test('parseMonitors — only the connected ones, connector + resolution label', () => {
    const mons = parseMonitors(KSCREEN);
    assert.equal(mons.length, 2);
    assert.deepEqual(mons[0], { name: 'DP-3', width: 2560, height: 1080, refresh: 144, active: true, priority: 1, label: 'DP-3 — 2560×1080' });
    // DP-1: no mode matching currentModeId -> no resolution, label = connector
    assert.deepEqual(mons[1], { name: 'DP-1', width: null, height: null, refresh: null, active: false, priority: 0, label: 'DP-1' });
});

test('parseMonitors — missing priority -> 0', () => {
    const mons = parseMonitors({ outputs: [{ name: 'HDMI-A-1', connected: true, enabled: true, modes: [] }] });
    assert.equal(mons[0].priority, 0);
});

test('parseMonitors — bad input', () => {
    assert.deepEqual(parseMonitors(null), []);
    assert.deepEqual(parseMonitors({}), []);
});
