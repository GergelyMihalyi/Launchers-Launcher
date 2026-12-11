'use strict';

// renderer/settings/system/settings-transfer.js — a failed import (main's `settings-import-failed` push: no relaunch comes) gives the rows
// back, and ✕ ✕ imports again.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../../helpers/renderer-env.js');

const settings = requireRenderer('settings/settings.js');
const { onSettingsImportFailed } = requireRenderer('settings/system/settings-transfer.js');
const { BTN } = requireRenderer('controller/controller-edge.js');

const pad = (...keys) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: keys.includes(i), value: 0 })), axes: [0, 0, 0, 0] });
const content = () => String(globalThis.document.getElementById('settingsContent').innerHTML);
const FILE = 'launchers-launcher-settings-2026-12-09.json';

test('a refused import — the rows come back and a new ✕ ✕ sends a second request', async () => {
    const imports = [];
    globalThis.launcher = stubLauncher({
        listSettingsExports: async () => ({ ok: true, items: [{ name: FILE, size: 2048 }] }),
        importSettings: (name) => { imports.push(name); },
    });
    const view = settings.SETTINGS_VIEWS['settings-transfer'];
    const tap = (btn) => { view.handle(pad()); view.handle(pad(btn)); view.handle(pad()); };
    settings.setSettingsView('settings-transfer');
    await view.open();
    tap(BTN.down); // onto the export file
    tap(BTN.cross); // arms
    tap(BTN.cross); // imports
    assert.deepEqual(imports, [FILE]);
    assert.doesNotMatch(content(), new RegExp(FILE));
    onSettingsImportFailed();
    assert.match(content(), new RegExp(FILE));
    tap(BTN.cross);
    tap(BTN.cross);
    assert.deepEqual(imports, [FILE, FILE]);
    settings.setSettingsView(null);
});
