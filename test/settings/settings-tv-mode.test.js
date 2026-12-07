'use strict';

// renderer/settings/settings-tv-mode.js — the row model of the "Close when entering TV mode" subview: the flatpak checkboxes, the native
// names + the "Add program" row, then the hand-written commands; every row has a stable key (the armed △ removal is tracked by it).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');

const { tvModeRows } = requireRenderer('settings/settings-tv-mode.js');

test('tvModeRows — the groups in order, the add row always there (even with nothing else)', () => {
    const rows = tvModeRows({ apps: ['com.spotify.Client'], native: ['firefox', 'soffice.bin'], commands: ['ssh nas sleep'] });
    assert.deepEqual(rows.map((r) => r.type), ['flatpak', 'native', 'native', 'add-native', 'cmd']);
    assert.deepEqual(rows.map((r) => r.key), ['flatpak:com.spotify.Client', 'native:firefox', 'native:soffice.bin', 'add-native', 'cmd:0:ssh nas sleep']);
    assert.deepEqual(tvModeRows({ apps: [], native: [], commands: [] }).map((r) => r.type), ['add-native']);
});

test('tvModeRows — two identical commands still get distinct keys (removing one never arms the other)', () => {
    const keys = tvModeRows({ apps: [], native: [], commands: ['x', 'x'] }).filter((r) => r.type === 'cmd').map((r) => r.key);
    assert.equal(new Set(keys).size, 2);
});

test('SETTINGS_VIEWS registration — the subview is reachable as "tv-mode"', () => {
    const { SETTINGS_VIEWS } = requireRenderer('settings/settings.js');
    assert.equal(typeof SETTINGS_VIEWS['tv-mode'].open, 'function');
    assert.equal(typeof SETTINGS_VIEWS['tv-mode'].handle, 'function');
});
