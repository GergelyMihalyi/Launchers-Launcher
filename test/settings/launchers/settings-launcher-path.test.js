'use strict';

// renderer/settings/launchers/settings-launcher-path.js — the manual path flow (the wizard's □ "set path", Settings → Launchers): ○ in the
// "which file is it?" list goes back to the folder browser, and that ○, still held, does not close the browser (the whole flow) too.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../../helpers/renderer-env.js');

const { createLauncherPathFlow } = requireRenderer('settings/launchers/settings-launcher-path.js');
const { BTN } = requireRenderer('controller/controller-edge.js');

const pad = (...keys) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: keys.includes(i), value: 0 })), axes: [0, 0, 0, 0] });
const flush = () => new Promise((r) => setImmediate(r));

test('○ in the executable pick list — back on the folder browser; the held ○ does not close it, slow or fast listing alike', async () => {
    const browses = [];
    globalThis.launcher = stubLauncher({
        browseDir: (p) => new Promise((res) => browses.push(() => res({ ok: true, path: p || '/apps', parent: '/', dirs: [] }))),
        findLauncherExecutables: async () => ({ ok: true, items: [{ path: '/apps/cemu', name: 'cemu' }, { path: '/apps/Cemu.AppImage', name: 'Cemu.AppImage' }] }),
    });
    const closed = [];
    const ui = { content: 'settingsContent', title: 'settingsPanelTitle', hint: 'settingsPanelHint' };
    const flow = createLauncherPathFlow({
        viewId: 'x', ui, isActive: () => true, scroll: () => {}, apply: false, onDone: () => {}, onClose: (gp) => closed.push(gp),
    });
    flow.open({ id: 'cemu', name: 'Cemu', manualPath: null });
    browses.shift()();
    await flush();
    flow.handle(pad());
    flow.handle(pad(BTN.cross)); // "✓ choose this folder" → two candidates → the pick list
    await flush();
    assert.match(String(globalThis.document.getElementById('settingsContent').innerHTML), /Cemu\.AppImage/);
    flow.handle(pad());
    flow.handle(pad(BTN.circle)); // back to the folder
    flow.handle(pad(BTN.circle)); // still held, the listing still out
    assert.equal(flow.isOpen(), true);
    browses.shift()();
    await flush();
    flow.handle(pad(BTN.circle)); // still held, the listing arrived
    assert.equal(flow.isOpen(), true);
    assert.deepEqual(closed, []);
    flow.handle(pad());
    flow.handle(pad(BTN.circle)); // a fresh ○ leaves
    assert.equal(closed.length, 1);
});
