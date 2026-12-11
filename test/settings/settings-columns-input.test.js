'use strict';

// renderer/settings/settings-columns-input.js — the two columns' gamepad input against the real modules: the press that opened Settings
// (the sidebar menu's ✕ / ▶) and the ▶ that entered the item list do not act again while held.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../helpers/renderer-env.js');

const settings = requireRenderer('settings/settings.js');
requireRenderer('settings/settings-simple-prefs.js'); // registers the Volume step view
const { SETTINGS_GROUPS } = requireRenderer('settings/settings-menu.js');
const { BTN } = requireRenderer('controller/controller-edge.js');

const pad = (...keys) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: keys.includes(i), value: 0 })), axes: [0, 0, 0, 0] });
const frame = (...keys) => settings.handleSettingsInput(pad(...keys));

for (const [name, btn] of [['✕', 'cross'], ['▶', 'right']]) {
    test(`Settings opened with ${name} still held (the sidebar menu) — the next frames stay on the category list`, () => {
        settings.settingsPanel.reset();
        settings.openSettings();
        frame(BTN[btn]);
        frame(BTN[btn]);
        assert.equal(settings.settingsZone, 'categories');
        frame();
        frame(BTN[btn]); // a fresh press steps in
        assert.equal(settings.settingsZone, 'items');
        settings.settingsPanel.reset();
    });
}

test('a held ▶ that enters the item list does not step the remembered value (Volume step); a fresh ▶ does', (t) => {
    const calls = [];
    globalThis.launcher = stubLauncher({ setPref: async (k, v) => { calls.push([k, v]); return { ok: true }; } });
    let now = 0;
    const realNow = performance.now;
    performance.now = () => now;
    t.after(() => { performance.now = realNow; });
    settings.settingsPanel.reset();
    settings.openSettings();
    settings.setSettingsGroupIndex(SETTINGS_GROUPS.findIndex((g) => g.id === 'sound'));
    settings.setSettingsMenuFocusIndex(settings.groupItems(settings.settingsGroupIndex).findIndex((m) => m.id === 'volume-step'));
    frame(); // the opening press released
    frame(BTN.right); // ▶ = into the item list
    assert.equal(settings.settingsZone, 'items');
    for (now = 50; now <= 1500; now += 50) frame(BTN.right); // held past the repeat delay
    assert.deepEqual(calls, []);
    frame();
    frame(BTN.right);
    assert.deepEqual(calls.map((c) => c[0]), ['volumeStep']);
    settings.settingsPanel.reset();
});
