'use strict';

// renderer/settings/system/settings-update.js — the dependency check answering while an update runs is kept: a failed update
// (`update-failed` redraws the view) shows its result, not "Checking…" for good.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../../helpers/renderer-env.js');

const settings = requireRenderer('settings/settings.js');
const update = requireRenderer('settings/system/settings-update.js');
const { tr } = requireRenderer('i18n/i18n.js');
const { BTN } = requireRenderer('controller/controller-edge.js');

const pad = (...keys) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: keys.includes(i), value: 0 })), axes: [0, 0, 0, 0] });
const flush = () => new Promise((r) => setImmediate(r));
const content = () => String(globalThis.document.getElementById('settingsContent').innerHTML);

test('✕ before the dependency check answered, then the update fails — the section shows the check\'s result', async () => {
    let answerDeps;
    globalThis.launcher = stubLauncher({
        checkUpdate: async () => ({ state: 'available', ahead: 2 }),
        checkDependencies: () => new Promise((res) => { answerDeps = res; }),
        applyUpdate: () => {},
    });
    const view = settings.SETTINGS_VIEWS.update;
    settings.setSettingsView('update');
    await view.open();
    await flush();
    view.handle(pad());
    view.handle(pad(BTN.cross)); // the update starts
    assert.equal(update.updateInProgress, true);
    answerDeps({ ok: false });
    await flush();
    // what the `update-failed` push does (renderer/ipc/settings-pushes.js)
    update.setUpdateInProgress(false);
    update.setUpdateStatus({ state: 'error', message: 'offline' });
    update.renderUpdateView();
    assert.equal(content().includes(tr('sv.depChecking')), false);
    assert.equal(content().includes(tr('sv.depUnavailable')), true);
    settings.setSettingsView(null);
});
