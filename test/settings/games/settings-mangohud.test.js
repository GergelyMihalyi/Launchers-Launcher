'use strict';

// renderer/settings/games/settings-mangohud-rows.js + settings-mangohud-preview.js — the view's rows from the status (values, the element list with
// its "needs" notes, the readiness fixes), the docked summary, the option stepping, the fix toasts, and the preview's rows / HTML.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../../helpers/renderer-env.js');

const { mangohudPreviewRows, mangohudPreviewHtml } = requireRenderer('settings/games/settings-mangohud-preview.js');
const {
    mangohudViewRows, mangohudSummaryText, mangohudStepOption, mangohudFixToast,
} = requireRenderer('settings/games/settings-mangohud-rows.js');

const t = (k, p) => (p ? `${k} ${JSON.stringify(p)}` : k);
const OPTIONS = {
    presets: ['fps', 'compact', 'detailed', 'custom'], positions: ['top-left', 'top-right'], sizes: ['small', 'medium', 'large'],
    backgrounds: ['none', 'translucent', 'dark'],
    elements: [{ id: 'fps', requires: null }, { id: 'cpu', requires: null }, { id: 'cpuTemp', requires: 'cpu' }],
};
const SETTINGS = { enabled: true, preset: 'compact', position: 'top-left', size: 'medium', background: 'translucent', elements: ['fps', 'cpuTemp'] };
const DATA = {
    ok: true, settings: SETTINGS, options: OPTIONS, host: { installed: false },
    apps: [
        { launcherId: 'pcsx2', name: 'PCSX2', appId: 'net.pcsx2.PCSX2', flatpak: true, branch: '25.08', layerInstalled: false, renderer: { supported: true, state: 'auto', label: 'Auto', ok: false }, ready: false },
        { launcherId: 'retroarch', name: 'RetroArch', appId: null, flatpak: false, renderer: { supported: true, state: 'vulkan', ok: true }, ready: false },
        { launcherId: 'cemu', name: 'Cemu', ready: true, renderer: { supported: true, ok: true } },
        { launcherId: 'melonds', name: 'melonDS', unsupported: true, ready: false, renderer: { supported: false } },
    ],
};
const ids = (rows) => rows.map((r) => r.id);

test('main rows — the switch, the four values, reset, then the host + each emulator with its fixes', () => {
    const rows = mangohudViewRows(DATA, 'main', t);
    assert.deepEqual(ids(rows), ['enabled', 'preset', 'position', 'size', 'background', 'reset', 'host',
        'vulkan:pcsx2', 'install:net.pcsx2.PCSX2', 'info', 'info', 'info']);
    assert.equal(rows[1].value, 'sv.mangohudPreset.compact');
    assert.equal(rows[6].label, 'sv.mangohudHostNone');
    assert.match(rows[9].label, /sv.mangohudAppNeedsHost/); // native RetroArch without the host package
    assert.match(rows[10].label, /sv.mangohudAppReady/);
    assert.match(rows[11].label, /sv.mangohudAppUnsupported/);
    assert.deepEqual(mangohudViewRows({ ...DATA, settings: { ...SETTINGS, preset: 'custom' } }, 'main', t).map((r) => r.id).slice(5, 7), ['elements', 'reset']);
    assert.deepEqual(mangohudViewRows(null, 'main', t), []);
});

test('element rows — on/off from the list, a child without its parent row says what it needs', () => {
    const rows = mangohudViewRows(DATA, 'elements', t);
    assert.deepEqual(rows.map((r) => [r.element, r.on]), [['fps', true], ['cpu', false], ['cpuTemp', true]]);
    assert.match(rows[2].note, /sv.mangohudRequires/);
    assert.equal(rows[0].note, '');
});

test('summary, option stepping (clamped / wrapping), fix toasts', () => {
    assert.equal(mangohudSummaryText(null, t), null);
    assert.equal(mangohudSummaryText({ ...SETTINGS, enabled: false }, t), 'settings.valueOff');
    assert.equal(mangohudSummaryText(SETTINGS, t), 'settings.valueOn · sv.mangohudPreset.compact');
    const o = ['a', 'b', 'c'];
    assert.equal(mangohudStepOption(o, 'c', 1, false), 'c');
    assert.equal(mangohudStepOption(o, 'c', 1, true), 'a');
    assert.equal(mangohudStepOption(o, 'a', -1, true), 'c');
    assert.deepEqual(mangohudFixToast({ fix: 'install', name: 'PCSX2' }, { ok: true }, t), ['toast.mangohudLayerInstalled {"name":"PCSX2"}', false]);
    assert.deepEqual(mangohudFixToast({ fix: 'vulkan', name: 'X' }, { ok: false, error: 'running' }, t)[1], true);
});

test('preview rows — MangoHud order, children inside their row, fps only', () => {
    const rows = mangohudPreviewRows({ fpsOnly: false, elements: ['fps', 'frametime', 'cpu', 'cpuTemp', 'gpu', 'gpuFan', 'ram', 'time'] });
    assert.deepEqual(rows.map((r) => r.cls), ['time', 'gpu', 'cpu', 'ram', 'fps', 'graph']);
    assert.equal(rows[1].values.length, 2);
    assert.deepEqual(mangohudPreviewRows({ fpsOnly: true, elements: ['fps'] }).map((r) => r.cls), ['fps']);
});

test('preview HTML — the position/size/background classes, dimmed when off', () => {
    const layout = { fpsOnly: false, horizontal: true, elements: ['fps'], position: 'bottom-right', size: 'large', background: 'dark' };
    const html = mangohudPreviewHtml(layout, false, t);
    for (const c of ['mh-pos-bottom-right', 'mh-size-large', 'mh-bg-dark', 'mh-horizontal', 'mh-off']) assert.ok(html.includes(c), c);
    assert.equal(mangohudPreviewHtml(null, true, t), '');
});
