'use strict';

// renderer/settings/games/settings-frame-gen-steps.js + settings-frame-gen.js — the setup wizard's steps from the status: which step is done,
// where the wizard opens, each step's rows (the fixes in order), the step navigation and the result toasts.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../../helpers/renderer-env.js');

const { frameGenWizardRows, frameGenStepHeader, frameGenFixToast, scopeFrameGenData } = requireRenderer('settings/games/settings-frame-gen.js');
const { frameGenStepDone, firstOpenFrameGenStep, frameGenStepRows } = requireRenderer('settings/games/settings-frame-gen-steps.js');

const t = (k, p) => (p ? `${k} ${JSON.stringify(p)}` : k);
const READY = {
    ok: true, layerVersion: 2, supportedVersion: 2, release: '2.0.0', legacy: [], dll: '/s/lsfg-vk.dll', performance: false,
    lossless: { installed: true, betaKey: 'lsfg-vk', dllName: 'lsfg-vk.dll' },
    apps: [{ launcherId: 'cemu', name: 'Cemu', ready: true, renderer: { supported: true, ok: true } }],
};
const ids = (rows) => rows.map((r) => r.id);

test('step done + where the wizard opens', () => {
    assert.equal(firstOpenFrameGenStep(READY), 2, 'all done → the last step');
    assert.equal(firstOpenFrameGenStep({ ...READY, layerVersion: 1 }), 0);
    assert.equal(firstOpenFrameGenStep({ ...READY, legacy: [{ manifest: '/x', scope: 'user' }] }), 0, 'a leftover 1.x keeps step 1 open');
    assert.equal(firstOpenFrameGenStep({ ...READY, lossless: { installed: true, betaKey: null, dllName: 'Lossless.dll' } }), 1);
    const melon = { launcherId: 'melonds', name: 'melonDS', unsupported: true, ready: false, renderer: { supported: false } };
    assert.equal(frameGenStepDone({ ...READY, apps: [...READY.apps, melon] }, 'apps'), true, 'an unsupported emulator does not hold it back');
    assert.equal(frameGenStepDone(null, 'layer'), false);
});

test('step 1 — install when not 2.x, remove a leftover 1.x', () => {
    assert.deepEqual(ids(frameGenStepRows({ ...READY, layerVersion: null }, 'layer', t)), ['info', 'install-lsfg']);
    const rows = frameGenStepRows({ ...READY, legacy: [{ manifest: '/usr/x', scope: 'system' }] }, 'layer', t);
    assert.deepEqual(ids(rows), ['info', 'remove-legacy']);
    assert.equal(rows[1].label, 'sv.frameGenRemoveLegacySystem');
});

test('step 2 — not installed / not on the beta branch / done', () => {
    const none = frameGenStepRows({ ...READY, dll: null, lossless: { installed: false } }, 'lossless', t);
    assert.deepEqual(none.map((r) => r.label), ['sv.frameGenLosslessNone', 'sv.frameGenOpenStore']);
    const beta = frameGenStepRows({ ...READY, dll: '/s/Lossless.dll', lossless: { installed: true, dllName: 'Lossless.dll' } }, 'lossless', t);
    assert.equal(beta[0].label, 'sv.frameGenLosslessBeta');
    assert.equal(beta[beta.length - 1].id, 'open-steam');
    assert.ok(!ids(frameGenStepRows(READY, 'lossless', t)).includes('open-steam'));
});

test('step 3 — per emulator: Vulkan first, then the flatpak fixes; unsupported / no config / unknown renderer', () => {
    const apps = [
        { launcherId: 'pcsx2', name: 'PCSX2', appId: 'net.pcsx2.PCSX2', flatpak: true, branch: '25.08', layerInstalled: false, dllVisible: false,
            ready: false, renderer: { supported: true, state: 'auto', label: 'Automatic', ok: false } },
        { launcherId: 'ppsspp', name: 'PPSSPP', ready: false, renderer: { supported: true, state: 'missing', label: '', ok: false } },
        { launcherId: 'melonds', name: 'melonDS', ready: false, unsupported: true, renderer: { supported: false } },
        { launcherId: 'custom-x', name: 'X', ready: true, renderer: null },
    ];
    const rows = frameGenStepRows({ ...READY, apps, display: { name: 'HDMI-A-1', refresh: 60 } }, 'apps', t);
    assert.deepEqual(ids(rows), ['vulkan', 'install', 'grant', 'info', 'info', 'info', 'info', 'performance']);
    assert.equal(rows[0].launcherId, 'pcsx2');
    assert.match(rows[0].label, /"current":"Automatic"/);
    assert.match(rows[3].label, /sv.frameGenAppNoConfig/);
    assert.match(rows[4].label, /sv.frameGenAppUnsupported/);
    assert.match(rows[5].label, /sv.frameGenAppReadyCheck/);
    assert.match(rows[6].label, /^sv.frameGenDisplay .*"fps2":30,"fps3":20,"fps4":15/);
    assert.equal(rows[6].sectionKey, 'sv.frameGenOptions');
});

test('wizard rows — Next / Back rows by position; the header marks the done steps', () => {
    assert.deepEqual(ids(frameGenWizardRows(READY, 0, t)).slice(-1), ['next']);
    assert.deepEqual(ids(frameGenWizardRows(READY, 1, t)).slice(-2), ['next', 'prev']);
    assert.deepEqual(ids(frameGenWizardRows(READY, 2, t)).slice(-1), ['prev']);
    assert.deepEqual(frameGenWizardRows({ ok: false }, 0, t), []);
    const tt = (k, p) => (k === 'sv.frameGenStepTitle' ? `${p.n}/${p.total} ${p.name}` : k.replace('sv.frameGenStep.', ''));
    const head = frameGenStepHeader({ ...READY, layerVersion: 1 }, 0, tt);
    assert.equal(head.title, '1/3 layer');
    assert.equal(head.progress, '1. layer •  ·  2. lossless ✓  ·  3. apps ✓');
});

test('scoped wizard — one emulator: only its rows, its readiness decides step 3, its name in the header', () => {
    const pcsx2 = { launcherId: 'pcsx2', name: 'PCSX2', ready: false, renderer: { supported: true, state: 'auto', label: 'Automatic', ok: false } };
    const data = { ...READY, apps: [...READY.apps, pcsx2] };
    assert.equal(scopeFrameGenData(data, null), data, 'no scope → unchanged');
    assert.equal(scopeFrameGenData(data, 'dolphin'), data, 'not listed → every emulator');
    const cemuOnly = scopeFrameGenData(data, 'cemu');
    assert.deepEqual(cemuOnly.apps.map((a) => a.launcherId), ['cemu']);
    assert.equal(frameGenStepDone(data, 'apps'), false);
    assert.equal(frameGenStepDone(cemuOnly, 'apps'), true, 'the other emulator does not keep the scoped step open');
    const rows = frameGenStepRows(scopeFrameGenData(data, 'pcsx2'), 'apps', t);
    assert.ok(rows.some((r) => r.id === 'vulkan' && r.launcherId === 'pcsx2') && !rows.some((r) => /Cemu/.test(r.label)));
    const tt = (k, p) => (k === 'sv.frameGenStepTitle' ? `${p.n}/${p.total} · ${p.name}` : k);
    assert.equal(frameGenStepHeader(cemuOnly, 2, tt, 'Cemu').title, '3/3 · Cemu');
    assert.match(frameGenStepHeader(cemuOnly, 2, tt, 'Cemu').progress, /3\. Cemu ✓/);
    assert.equal(frameGenStepHeader(cemuOnly, 1, tt, 'Cemu').title, '2/3 · sv.frameGenStep.lossless', 'the other steps keep their names');
});

test('result toasts — ok per action, the not-writable folder, a running emulator, manual removal', () => {
    assert.deepEqual(frameGenFixToast({ id: 'install-lsfg' }, { ok: true, version: '2.0.0' }, t),
        ['toast.frameGenLsfgInstalled {"version":"2.0.0","name":""}', false]);
    assert.deepEqual(frameGenFixToast({ id: 'install-lsfg' }, { ok: false, error: 'not-writable', dirs: ['/h/.local/lib'] }, t),
        ['toast.frameGenNotWritable {"dir":"/h/.local/lib"}', true]);
    assert.deepEqual(frameGenFixToast({ id: 'vulkan', name: 'PCSX2' }, { ok: false, error: 'running' }, t), ['toast.frameGenCloseFirst {"name":"PCSX2"}', true]);
    assert.deepEqual(frameGenFixToast({ id: 'remove-legacy' }, { ok: false, manual: ['/usr/x.json'] }, t), ['toast.frameGenLegacyManual {"path":"/usr/x.json"}', true]);
    assert.deepEqual(frameGenFixToast({ id: 'grant' }, null, t), ['toast.frameGenFixFailed', true]);
});
