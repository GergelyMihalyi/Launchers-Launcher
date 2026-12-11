'use strict';

// renderer/settings/output/settings-startup.js + the `audio-sink-changed` answer of renderer/ipc/settings-pushes.js — when main moved the
// startup sink after a monitor change (lib/output/startup-sink-follow.js) the warning shows and the open view's "at startup" marker
// follows; a startup sink left on a monitor that is off only warns.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../../helpers/renderer-env.js');

const settings = requireRenderer('settings/settings.js');
const startup = requireRenderer('settings/output/settings-startup.js');
const { wireSettingsPushes } = requireRenderer('ipc/settings-pushes.js');
const { tr } = requireRenderer('i18n/i18n.js');

const DESK = { name: 'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra3', description: 'Desk speakers' };
const TV = { name: 'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra2', description: 'Living room TV' };
const el = (id) => globalThis.document.getElementById(id);

// The row (its markup) of one sink in the open view.
function sinkRow(description) {
    return String(el('settingsContent').innerHTML).split('settings-item').find((part) => part.includes(description)) || '';
}

async function openWithPush() {
    let push = null;
    globalThis.launcher = stubLauncher({
        onAudioSinkChanged: (cb) => { push = cb; },
        listMonitors: async () => ({ ok: true, items: [{ name: 'DP-3', label: 'DP-3 — 3840×2160' }] }),
        listAudioSinks: async () => ({ ok: true, items: [DESK, TV] }),
        getDisplayConfig: async () => ({ monitor: 'DP-3', sink: DESK.name }),
    });
    wireSettingsPushes();
    settings.setSettingsView('startup-output');
    await settings.SETTINGS_VIEWS['startup-output'].open();
    return push;
}

test('startupFollowed → a warning toast and the "at startup" marker moves; startupOrphan → only the warning', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
    const push = await openWithPush();
    assert.equal(sinkRow(DESK.description).includes(tr('sv.startupTag')), true);
    push({ success: true, name: TV.name, description: TV.description, startupFollowed: true });
    assert.equal(startup.startupConfig.sink, TV.name);
    assert.equal(sinkRow(TV.description).includes(tr('sv.startupTag')), true);
    assert.equal(sinkRow(DESK.description).includes(tr('sv.startupTag')), false);
    assert.equal(el('status').textContent, tr('toast.startupSinkFollowed', { name: TV.description }));
    assert.match(el('status').className, /error/, 'shown as a warning');

    t.mock.timers.tick(5000); // the toast ends …
    t.mock.timers.tick(1000); // … and the queue drains
    push({ success: false, name: TV.name, startupOrphan: true });
    assert.equal(startup.startupConfig.sink, TV.name, 'the saved sink stays');
    assert.equal(el('status').textContent, tr('toast.startupSinkOrphan'));
    settings.setSettingsView(null);
});
