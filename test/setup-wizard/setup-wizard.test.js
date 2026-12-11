'use strict';

// renderer/setup-wizard/setup-wizard.js — a step whose queries are still out (the game folder probe waits on a sleeping NAS) shows the
// loader and takes no ✕: clicking through can no longer commit empty lists (which erased the stored main controller).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../helpers/renderer-env.js');

const wizard = requireRenderer('setup-wizard/setup-wizard.js');
const state = requireRenderer('state.js');
const { wizStepInfo } = requireRenderer('setup-wizard/wizard-steps.js');
const { BTN } = requireRenderer('controller/controller-edge.js');

const pad = (...keys) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: keys.includes(i), value: 0 })), axes: [0, 0, 0, 0] });
const flush = () => new Promise((r) => setImmediate(r));
const DS = { mac: 'AA:BB:CC:DD:EE:FF', name: 'DualSense', type: 'playstation', connected: true };

test('the game folder query still out — the launcher step waits (loader, ✕ inert); once it answers, ✕ through keeps the stored choices', async (t) => {
    const savedHome = state.homeView;
    state.setHomeView(new Proxy({}, { get: () => () => {} })); // the commit redraws home: every contract method a no-op
    t.after(() => state.setHomeView(savedHome));
    const finished = [];
    let answerEmu;
    globalThis.launcher = stubLauncher({
        listMonitors: async () => ({ ok: true, items: [{ name: 'DP-1', label: 'Monitor' }] }),
        listAudioSinks: async () => ({ ok: true, items: [{ name: 'hdmi', description: 'HDMI' }] }),
        listBtDevices: async () => ({ ok: true, items: [DS] }),
        getDisplayConfig: async () => ({ monitor: 'DP-1', sink: 'hdmi' }),
        getPref: async (key) => (key === 'mainController' ? { mac: DS.mac, name: DS.name, type: DS.type } : null),
        listLauncherCatalog: async () => ({ ok: true, items: [] }),
        getSelftest: async () => [],
        getEmuSetup: () => new Promise((res) => { answerEmu = res; }),
        finishSetup: (payload) => { finished.push(payload); },
    });
    wizard.setupWizard.reset();
    wizard.openSetupWizard(false);
    await flush();
    const press = () => { wizard.handleSetupWizardInput(pad()); wizard.handleSetupWizardInput(pad(BTN.cross)); };
    for (let i = 0; i < 12; i++) press();
    assert.equal(wizStepInfo(wizard.wizStep).id, 'launchers');
    assert.match(String(globalThis.document.getElementById('setupContent').innerHTML), /launcher-loader|loader/);
    assert.deepEqual(finished, []);
    answerEmu({ ok: true, romRoot: '', emulatorIds: [] });
    await flush();
    for (let i = 0; i < 12 && !finished.length; i++) press();
    assert.equal(finished.length, 1);
    assert.equal(finished[0].monitor, 'DP-1');
    assert.equal(finished[0].sink, 'hdmi');
    assert.equal(finished[0].mainController && finished[0].mainController.mac, DS.mac);
});
