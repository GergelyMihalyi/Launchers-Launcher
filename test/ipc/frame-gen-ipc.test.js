'use strict';

// lib/ipc/frame-gen-ipc.js — readiness status, per-game setting, the two confirmed flatpak fixes, the launch env.

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerFrameGenIpc } = require('../../lib/ipc/frame-gen-ipc.js');
const { fakeIpcMain, fakeLog } = require('../helpers/ipc.js');

const DLL = '/home/u/.local/share/Steam/steamapps/common/Lossless Scaling/Lossless.dll';
const LAUNCHERS = [
    { id: 'steam', name: 'Steam', cmd: 'steam', args: [] },
    { id: 'pcsx2', name: 'PCSX2', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2'] },
    { id: 'rpcs3', name: 'RPCS3', cmd: 'rpcs3', args: [] },
    { id: 'retroarch', name: 'RetroArch', cmd: 'retroarch', args: [] },
    { id: 'custom-x', name: 'X', cmd: 'x', args: [] },
];

function fakeConfig() {
    const data = {};
    return { get: (k, fb) => (k in data ? JSON.parse(JSON.stringify(data[k])) : fb), set: (k, v) => { data[k] = v; }, data };
}

function setup({
    layer = 2, dll = DLL, sandbox = { branch: '25.08', layerInstalled: false, dllVisible: false }, monitors = async () => [],
    renderers = {}, legacy = [], logo = null, onEnvChanged = () => {}, emulatorSources,
} = {}) {
    const ipcMain = fakeIpcMain();
    const log = fakeLog();
    const installs = [];
    const grantsCalls = [];
    const h = registerFrameGenIpc({
        ipcMain, log, config: fakeConfig(),
        getLaunchers: () => LAUNCHERS,
        defaultSteamRoot: () => '/home/u/.steam/steam',
        getCustomGameSources: () => [{ launcherId: 'custom-x' }],
        listMonitors: monitors,
        onEnvChanged,
        ...(emulatorSources ? { emulatorSources } : {}),
        detect: () => ({ version: layer, manifest: layer ? '/m.json' : null }),
        findLossless: () => ({ installed: !!dll, betaKey: dll ? 'lsfg-vk' : null, dll }),
        findLogo: () => logo,
        findLegacy: () => legacy,
        rendererOf: (id) => (id in renderers ? renderers[id] : null),
        lsfgFlatpak: {
            checkApp: async (appId) => ({ appId, ...sandbox }),
            installLayer: async (branch) => { installs.push(branch); return { ok: true }; },
            layerBranchFor: async () => sandbox.branch,
        },
        grants: { grant: async (...args) => { grantsCalls.push(args); return { ok: true }; } },
    });
    return { ipcMain, log, h, installs, grantsCalls };
}

test('channels', () => {
    assert.deepEqual(setup().ipcMain.channels(), [
        'get-frame-gen', 'get-frame-gen-games', 'get-frame-gen-status', 'grant-frame-gen-dll', 'install-frame-gen-layer', 'set-frame-gen',
        'set-frame-gen-flow-scale', 'set-frame-gen-fps-cap', 'set-frame-gen-performance',
    ]);
});

test('FPS cap per game: on by default, switched off is stored; the env from the CURRENT display, only with frame generation', async () => {
    const { ipcMain, h } = setup({ monitors: async () => [{ name: 'HDMI-A-1', refresh: 120, active: true, priority: 1 }] });
    assert.deepEqual(await h.fpsCapEnv('heroic-game-X'), {}, 'no frame generation → no cap');
    await ipcMain.invoke('set-frame-gen', { key: 'heroic-game-X', multiplier: 2 });
    assert.equal((await ipcMain.invoke('get-frame-gen', 'heroic-game-X')).fpsCap, true);
    assert.deepEqual(await h.fpsCapEnv('heroic-game-X'), { DXVK_FRAME_RATE: '60', VKD3D_FRAME_RATE: '60' });
    assert.deepEqual(await ipcMain.invoke('set-frame-gen-fps-cap', { key: 'heroic-game-X', on: false }), { ok: true, on: false });
    assert.equal((await ipcMain.invoke('get-frame-gen', 'heroic-game-X')).fpsCap, false);
    assert.deepEqual(await h.fpsCapEnv('heroic-game-X'), {});
    assert.equal((await ipcMain.invoke('set-frame-gen-fps-cap', { key: 'heroic-game-X', on: 'yes' })).ok, false);
    assert.deepEqual(await ipcMain.invoke('set-frame-gen-fps-cap', { key: 'heroic-game-X', on: true }), { ok: true, on: true });
    assert.equal((await ipcMain.invoke('get-frame-gen', 'heroic-game-X')).fpsCap, true);
});

test('status — the display is queried fresh on every call (not cached), a query error gives null', async () => {
    let hz = 60;
    let calls = 0;
    const { ipcMain } = setup({ monitors: async () => { calls++; if (hz < 0) throw new Error('kscreen'); return [{ name: 'HDMI-A-1', refresh: hz, active: true, priority: 1 }]; } });
    assert.deepEqual((await ipcMain.invoke('get-frame-gen-status')).display, { name: 'HDMI-A-1', refresh: 60 });
    hz = 120;
    assert.deepEqual((await ipcMain.invoke('get-frame-gen-status')).display, { name: 'HDMI-A-1', refresh: 120 });
    hz = -1;
    const st = await ipcMain.invoke('get-frame-gen-status');
    assert.equal(st.display, null);
    assert.equal(st.ok, true);
    assert.equal(calls, 3);
});

test('status — per-app readiness', async () => {
    const { ipcMain } = setup();
    const s = await ipcMain.invoke('get-frame-gen-status', { refresh: true });
    assert.equal(s.ok, true);
    assert.equal(s.layerVersion, 2);
    assert.equal(s.dll, DLL);
    const byId = Object.fromEntries(s.apps.map((a) => [a.launcherId, a]));
    assert.equal(byId.pcsx2.flatpak, true);
    assert.equal(byId.pcsx2.ready, false);
    assert.equal(byId.pcsx2.branch, '25.08');
    assert.equal(byId.retroarch.ready, true, 'native: the host is enough');
    assert.deepEqual(s.lossless, { installed: true, betaKey: 'lsfg-vk', dllName: 'Lossless.dll' });
    assert.deepEqual(s.legacy, []);
    assert.match(s.release, /^2\./);
});

test('status — the renderer: not Vulkan / unsupported blocks readiness, unknown (custom source) does not', async () => {
    const { ipcMain } = setup({ renderers: {
        retroarch: { supported: true, state: 'other', label: 'OpenGL', ok: false },
        pcsx2: { supported: false },
    } });
    const byId = Object.fromEntries((await ipcMain.invoke('get-frame-gen-status')).apps.map((a) => [a.launcherId, a]));
    assert.equal(byId.retroarch.ready, false);
    assert.equal(byId.retroarch.renderer.label, 'OpenGL');
    assert.equal(byId.pcsx2.unsupported, true);
    assert.equal(byId['custom-x'].renderer, null);
    assert.equal(byId['custom-x'].ready, true);
});

test('get-frame-gen-games — every game with a multiplier (the cover badge)', async () => {
    const { ipcMain } = setup();
    await ipcMain.invoke('set-frame-gen', { key: 'duckstation-game-SLUS-00402', multiplier: 2 });
    await ipcMain.invoke('set-frame-gen', { key: 'retroarch-rom:/r/a.sfc', multiplier: 3 });
    await ipcMain.invoke('set-frame-gen', { key: 'retroarch-rom:/r/a.sfc', multiplier: 0 });
    assert.deepEqual(await ipcMain.invoke('get-frame-gen-games'), { ok: true, games: { 'duckstation-game-SLUS-00402': 2 }, badge: null });
});

test('get-frame-gen-games — the badge is Lossless Scaling\'s logo from the Steam cache, as a file URL', async () => {
    const { ipcMain } = setup({ logo: '/home/u/.steam/steam/appcache/librarycache/993090/logo.png' });
    const res = await ipcMain.invoke('get-frame-gen-games');
    assert.equal(res.badge, 'file:///home/u/.steam/steam/appcache/librarycache/993090/logo.png');
});

test('get-frame-gen — `envBlocked`: the reason its next launch goes without the env (the source\'s `launch.envBlocked`)', async () => {
    const emulatorSources = { recomplauncher: { launch: { envBlocked: (id) => (id === 'totk' ? 'setup' : '') } } };
    const { ipcMain } = setup({ emulatorSources });
    assert.equal((await ipcMain.invoke('get-frame-gen', 'recomplauncher-game-totk')).envBlocked, 'setup');
    assert.equal((await ipcMain.invoke('get-frame-gen', 'recomplauncher-game-heylisten')).envBlocked, '');
    assert.equal((await ipcMain.invoke('get-frame-gen', 'pcsx2-game-abc')).envBlocked, '');
});

test('set / get per game; launchEnv only with a ready host', async () => {
    const { ipcMain, h, log } = setup();
    assert.deepEqual(await ipcMain.invoke('set-frame-gen', { key: 'pcsx2-game-abc', multiplier: 2 }), { ok: true, multiplier: 2 });
    assert.deepEqual(await ipcMain.invoke('get-frame-gen', 'pcsx2-game-abc'), { ok: true, multiplier: 2, fpsCap: true, flowScale: 1, envBlocked: '' });
    assert.deepEqual(h.launchEnv('pcsx2-game-abc'), { LSFGVK_ENV: '1', LSFGVK_MULTIPLIER: '2', LSFGVK_DLL_PATH: DLL });
    assert.deepEqual(h.launchEnv('other'), {});
    await ipcMain.invoke('set-frame-gen-performance', true);
    assert.equal(h.launchEnv('pcsx2-game-abc').LSFGVK_PERFORMANCE_MODE, '1');

    const old = setup({ layer: 1 });
    await old.ipcMain.invoke('set-frame-gen', { key: 'k', multiplier: 3 });
    assert.deepEqual(old.h.launchEnv('k'), {}, 'a 1.x layer → launch without');
    assert.ok(old.log.lines.some((l) => l.startsWith('WARN ')));
    assert.ok(log.lines.some((l) => l.includes('pcsx2-game-abc: 2×')));
});

test('flow scale per game: stored, in get-frame-gen, in the launch env (locale-proof form), and the Steam env files resync', async () => {
    let changed = 0;
    const { ipcMain, h, log } = setup({ onEnvChanged: () => { changed++; } });
    await ipcMain.invoke('set-frame-gen', { key: 'duckstation-game-A', multiplier: 2 });
    const before = changed;
    assert.deepEqual(await ipcMain.invoke('set-frame-gen-flow-scale', { key: 'duckstation-game-A', flowScale: 0.75 }), { ok: true, flowScale: 0.75 });
    assert.equal(changed, before + 1);
    assert.equal((await ipcMain.invoke('get-frame-gen', 'duckstation-game-A')).flowScale, 0.75);
    assert.equal(h.launchEnv('duckstation-game-A').LSFGVK_FLOW_SCALE, '75e-2');
    assert.ok(log.lines.some((l) => l.includes('duckstation-game-A: 2×, flow scale 75%')));
    assert.equal((await ipcMain.invoke('set-frame-gen-flow-scale', { key: 'duckstation-game-A', flowScale: 0.3 })).ok, false);
    await ipcMain.invoke('set-frame-gen-flow-scale', { key: 'duckstation-game-A', flowScale: 1 });
    assert.equal('LSFGVK_FLOW_SCALE' in h.launchEnv('duckstation-game-A'), false, 'the default is not sent');
    await ipcMain.invoke('set-frame-gen-flow-scale', { key: 'other', flowScale: 0.5 });
    assert.deepEqual(h.launchEnv('other'), {}, 'a flow scale without a multiplier → nothing');
});

test('fixes run only for an app the fresh status reports as needing them; DLL grant is read-only', async () => {
    const { ipcMain, installs, grantsCalls } = setup();
    assert.deepEqual(await ipcMain.invoke('install-frame-gen-layer', { appId: 'net.pcsx2.PCSX2' }), { ok: true });
    assert.deepEqual(installs, ['25.08']);
    assert.deepEqual(await ipcMain.invoke('grant-frame-gen-dll', { appId: 'net.pcsx2.PCSX2' }), { ok: true });
    assert.deepEqual(grantsCalls, [['net.pcsx2.PCSX2', '/home/u/.local/share/Steam/steamapps/common/Lossless Scaling', { readOnly: true }]]);
    // an app that is not in the list / not flatpak / bad id → nothing
    assert.equal((await ipcMain.invoke('install-frame-gen-layer', { appId: 'org.other.App' })).ok, false);
    assert.equal((await ipcMain.invoke('grant-frame-gen-dll', { appId: '../x' })).ok, false);
    assert.equal(installs.length, 1);

    const ready = setup({ sandbox: { branch: '25.08', layerInstalled: true, dllVisible: true } });
    assert.equal((await ready.ipcMain.invoke('install-frame-gen-layer', { appId: 'net.pcsx2.PCSX2' })).ok, false);
    assert.equal((await ready.ipcMain.invoke('grant-frame-gen-dll', { appId: 'net.pcsx2.PCSX2' })).ok, false);
});

test('missing deps throw at construction', () => {
    assert.throws(() => registerFrameGenIpc({ ipcMain: fakeIpcMain(), log: fakeLog(), config: fakeConfig(), getLaunchers: () => [] }),
        /missing deps: defaultSteamRoot/);
});
