'use strict';

// lib/ipc/mangohud-ipc.js — readiness status, settings, per-game override, the confirmed extension install, the launch env.

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerMangohudIpc } = require('../../lib/ipc/mangohud-ipc.js');
const { fakeIpcMain, fakeLog } = require('../helpers/ipc.js');

const LAUNCHERS = [
    { id: 'steam', name: 'Steam', cmd: 'steam', args: [] },
    { id: 'pcsx2', name: 'PCSX2', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2'] },
    { id: 'retroarch', name: 'RetroArch', cmd: 'retroarch', args: [] },
    { id: 'melonds', name: 'melonDS', cmd: 'flatpak', args: ['run', 'net.kuribo64.melonDS'] },
];

function fakeConfig() {
    const data = {};
    return { get: (k, fb) => (k in data ? JSON.parse(JSON.stringify(data[k])) : fb), set: (k, v) => { data[k] = v; }, data };
}

function setup({ host = true, installed = false, branchFails = false, glShim = true } = {}) {
    const ipcMain = fakeIpcMain();
    const installs = [];
    const h = registerMangohudIpc({
        ipcMain, log: fakeLog(), config: fakeConfig(), getLaunchers: () => LAUNCHERS,
        detect: () => ({ installed: host, manifest: host ? '/m.json' : null }),
        glShimInstalled: () => glShim,
        badgeIcon: () => (host ? { file: '/d/badges/mangohud.svg', tile: false } : null),
        rendererOf: (id) => ({
            pcsx2: { supported: true, state: 'vulkan', label: 'Vulkan', ok: true },
            retroarch: { supported: true, state: 'other', label: 'OpenGL', ok: false },
            melonds: { supported: false },
        })[id] || null,
        layerExt: {
            ref: (b) => `x//${b}`,
            branchFor: async () => { if (branchFails) throw new Error('boom'); return '25.08'; },
            installed: async () => installed,
            install: async (b) => { installs.push(b); return { ok: true }; },
        },
    });
    return { ipcMain, h, installs };
}

test('channels', () => {
    const { ipcMain } = setup();
    for (const ch of ['get-mangohud-status', 'set-mangohud-settings', 'reset-mangohud-look', 'get-mangohud-game', 'set-mangohud-game', 'install-mangohud-layer', 'get-mangohud-games']) {
        assert.ok(ipcMain.channels().includes(ch), ch);
    }
});

test('status — the env-taking launchers (+ Steam); flatpak needs the extension, native the host layer, both a Vulkan renderer', async () => {
    const { h } = setup();
    const st = await h.getStatus();
    assert.deepEqual(st.apps.map((a) => a.launcherId), ['steam', 'pcsx2', 'retroarch', 'melonds']);
    const by = Object.fromEntries(st.apps.map((a) => [a.launcherId, a]));
    assert.equal(by.pcsx2.ready, false); // extension missing
    assert.equal(by.pcsx2.branch, '25.08');
    assert.equal(by.retroarch.ready, false); // OpenGL
    assert.equal(by.melonds.unsupported, true);
    assert.equal(st.host.installed, true);
    assert.deepEqual(st.options.presets, ['fps', 'compact', 'detailed', 'custom']);
    assert.equal(st.layout.preset, 'compact');
    const pcsx2 = (s) => s.apps.find((a) => a.launcherId === 'pcsx2');
    assert.equal(pcsx2(await setup({ installed: true }).h.getStatus()).ready, true);
    assert.equal(pcsx2(await setup({ branchFails: true }).h.getStatus()).checkFailed, true);
});

test('settings + per game + launch env', async () => {
    const { h } = setup();
    assert.deepEqual(h.setSettings({ size: 'huge' }), { ok: false });
    assert.deepEqual(h.launchEnv('pcsx2-game-a'), {}); // off by default
    const r = h.setSettings({ enabled: true, preset: 'fps' });
    assert.equal(r.ok, true);
    assert.equal(r.layout.fpsOnly, true);
    assert.equal(h.launchEnv('pcsx2-game-a').MANGOHUD, '1');
    assert.equal(h.launchEnv('pcsx2-game-a')['LD_PRELOAD+'], undefined); // a spawned launch: Vulkan only
    assert.equal(h.launchEnv('steam-game-1', { hostPreload: true })['LD_PRELOAD+'], '/usr/$LIB/mangohud/libMangoHud_shim.so');
    assert.deepEqual(h.setGame({ key: 'pcsx2-game-a', mode: 'off' }), { ok: true, mode: 'off', defaultOn: true });
    assert.deepEqual(h.launchEnv('pcsx2-game-a'), {});
    assert.deepEqual(h.getGame('pcsx2-game-a'), { ok: true, mode: 'off', defaultOn: true });
    assert.equal(h.resetLook().settings.preset, 'compact');
});

test('launch env for the Steam wrapper — the OpenGL shim only when the host has it', () => {
    const { h } = setup({ glShim: false });
    h.setSettings({ enabled: true });
    const env = h.launchEnv('steam-game-1', { hostPreload: true });
    assert.equal(env.MANGOHUD, '1');
    assert.equal(env['LD_PRELOAD+'], undefined);
});

test('install — only for an app the fresh status reports as missing it', async () => {
    const { h, installs } = setup();
    assert.deepEqual(await h.installLayer({ appId: 'net.pcsx2.PCSX2' }), { ok: true });
    assert.deepEqual(installs, ['25.08']);
    assert.equal((await h.installLayer({ appId: 'org.evil.App' })).ok, false);
    assert.equal((await h.installLayer({ appId: '--user' })).ok, false);
    const done = setup({ installed: true });
    assert.equal((await done.h.installLayer({ appId: 'net.pcsx2.PCSX2' })).ok, false);
    assert.deepEqual(done.installs, []);
});

test('get-mangohud-games — the default + the per-game choices + the (transparent) icon as a file:// URL (none → null)', async () => {
    const { ipcMain } = setup();
    await ipcMain.invoke('set-mangohud-game', { key: 'pcsx2-game-A', mode: 'on' });
    const res = await ipcMain.invoke('get-mangohud-games');
    assert.equal(res.ok, true);
    assert.deepEqual(res.games, { 'pcsx2-game-A': true });
    assert.equal(typeof res.defaultOn, 'boolean');
    assert.equal(res.badge, 'file:///d/badges/mangohud.svg');
    assert.equal(res.badgeTile, false);
    assert.equal((await setup({ host: false }).ipcMain.invoke('get-mangohud-games')).badge, null);
});
