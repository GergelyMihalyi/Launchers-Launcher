'use strict';

// renderer/settings/output/settings-tv-mode.js — the row model of the "Apps to close on controller start" subview: the flatpak checkboxes, the
// native names + the "Add program" row, then the hand-written commands; every row has a stable key (the armed △ removal is tracked by it).
// With `controllerAutostart` off the list never runs — a warning line heads it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../../helpers/renderer-env.js');

const { tvModeRows } = requireRenderer('settings/output/settings-tv-mode.js');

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

// The view opened against the real modules (settings.js underneath), `window.launcher` stubbed.
const { stubLauncher } = require('../../helpers/renderer-env.js');
const settings = requireRenderer('settings/settings.js');
const { tr } = requireRenderer('i18n/i18n.js');
const flush = () => new Promise((r) => setImmediate(r));
const content = () => document.getElementById('settingsContent').innerHTML;

async function openTvMode(autostart) {
    globalThis.launcher = stubLauncher({
        listTvModeApps: async () => ({ running: [], selected: ['org.mozilla.firefox'], closeNative: [], nativeRunning: [], preCommands: [] }),
        getPref: async (key) => (key === 'controllerAutostart' ? autostart : undefined),
    });
    settings.setSettingsView('tv-mode');
    await settings.SETTINGS_VIEWS['tv-mode'].open();
    await flush();
}

test('autostart off — a warning naming "Start on controller connect" heads the list; on / never set — no warning', async () => {
    const warning = () => tr('sv.tvAutostartOff', { item: tr('menu.controller-autostart') });
    await openTvMode(false);
    assert.ok(content().includes('tag-warn'), 'the warning line is shown');
    assert.ok(content().includes(warning()));
    assert.ok(content().indexOf('tag-warn') < content().indexOf('org.mozilla.firefox'), 'above the rows');
    for (const value of [true, undefined]) {
        await openTvMode(value);
        assert.ok(!content().includes(warning()), `no warning for ${value}`);
        assert.ok(content().includes('org.mozilla.firefox'));
    }
    settings.setSettingsView(null);
});
