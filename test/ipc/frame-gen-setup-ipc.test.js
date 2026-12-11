'use strict';

// lib/ipc/frame-gen-setup-ipc.js — the setup wizard's actions run only for what the fresh status reports as missing.

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerFrameGenSetupIpc, losslessSteamUri } = require('../../lib/ipc/frame-gen-setup-ipc.js');
const { fakeIpcMain, fakeLog } = require('../helpers/ipc.js');

const LAUNCHERS = [
    { id: 'steam', name: 'Steam', cmd: 'flatpak', args: ['run', 'com.valvesoftware.Steam'] },
    { id: 'retroarch', name: 'RetroArch', cmd: 'flatpak', args: ['run', 'org.libretro.RetroArch'] },
    { id: 'cemu', name: 'Cemu', cmd: 'flatpak', args: ['run', 'info.cemu.Cemu'] },
];

function setup(status, { running = false } = {}) {
    const ipcMain = fakeIpcMain();
    const calls = { install: 0, remove: [], spawn: [], host: [], vulkan: [], invalidate: 0 };
    registerFrameGenSetupIpc({
        ipcMain, log: fakeLog(), getLaunchers: () => LAUNCHERS,
        frameGen: { freshStatus: async () => status, invalidate: () => { calls.invalidate++; } },
        spawnGame: (launch) => calls.spawn.push(launch),
        onHostInstall: (active) => calls.host.push(active),
        installer: {
            install: async () => { calls.install++; return { ok: true, version: '2.0.0' }; },
            removeLegacy: async (legacy) => { calls.remove.push(legacy); return { ok: true, removed: [], manual: [] }; },
            legacyPackages: async () => ({ distro: null, names: [] }),
        },
        isRunning: async () => running,
        setRenderer: async (id, { isRunning }) => { calls.vulkan.push(id); return (await isRunning()) ? { ok: false, error: 'running' } : { ok: true }; },
    });
    return { ipcMain, calls };
}

const BASE = { ok: true, layerVersion: null, supportedVersion: 2, legacy: [], lossless: { installed: true }, apps: [] };

test('channels', () => {
    assert.deepEqual(setup(BASE).ipcMain.channels(), ['install-lsfg-vk', 'open-lossless-steam', 'remove-lsfg-vk-legacy', 'set-emulator-vulkan']);
});

test('install-lsfg-vk — only without a 2.x layer', async () => {
    const none = setup(BASE);
    assert.deepEqual(await none.ipcMain.invoke('install-lsfg-vk'), { ok: true, version: '2.0.0' });
    const has = setup({ ...BASE, layerVersion: 2 });
    assert.equal((await has.ipcMain.invoke('install-lsfg-vk')).ok, false);
    assert.equal(has.calls.install, 0);
});

test('remove-lsfg-vk-legacy — the foreground guard pauses only for a system package', async () => {
    const sys = setup({ ...BASE, legacy: [{ manifest: '/usr/share/x.json', scope: 'system' }] });
    assert.equal((await sys.ipcMain.invoke('remove-lsfg-vk-legacy')).ok, true);
    assert.deepEqual(sys.calls.host, [true, false]);
    const user = setup({ ...BASE, legacy: [{ manifest: '/h/x.json', scope: 'user' }] });
    await user.ipcMain.invoke('remove-lsfg-vk-legacy');
    assert.deepEqual(user.calls.host, []);
    assert.equal((await setup(BASE).ipcMain.invoke('remove-lsfg-vk-legacy')).ok, false);
});

test('open-lossless-steam — Big Picture via the added Steam launcher: library page when installed, else the store', async () => {
    const { ipcMain, calls } = setup(BASE);
    await ipcMain.invoke('open-lossless-steam');
    assert.deepEqual(calls.spawn, [{
        appId: 'steam', cmd: 'flatpak', args: ['run', 'com.valvesoftware.Steam', '-gamepadui', '-tenfoot', 'steam://nav/games/details/993090'],
    }]);
    assert.equal(losslessSteamUri(false), 'steam://store/993090');
});

test('set-emulator-vulkan — only for an app whose renderer is known, supported and not Vulkan; refused while running', async () => {
    const apps = [
        { launcherId: 'retroarch', renderer: { supported: true, state: 'other', ok: false } },
        { launcherId: 'cemu', renderer: { supported: true, state: 'vulkan', ok: true } },
    ];
    const { ipcMain, calls } = setup({ ...BASE, apps });
    assert.deepEqual(await ipcMain.invoke('set-emulator-vulkan', { launcherId: 'retroarch' }), { ok: true });
    assert.deepEqual(await ipcMain.invoke('set-emulator-vulkan', { launcherId: 'cemu' }), { ok: false, error: 'not-needed' });
    assert.deepEqual(await ipcMain.invoke('set-emulator-vulkan', { launcherId: 'nope' }), { ok: false, error: 'not-needed' });
    assert.deepEqual(calls.vulkan, ['retroarch']);
    const busy = setup({ ...BASE, apps }, { running: true });
    assert.deepEqual(await busy.ipcMain.invoke('set-emulator-vulkan', { launcherId: 'retroarch' }), { ok: false, error: 'running' });
});

test('missing deps throw at construction', () => {
    assert.throws(() => registerFrameGenSetupIpc({ ipcMain: fakeIpcMain(), log: fakeLog(), getLaunchers: () => [], frameGen: {} }),
        /missing deps: spawnGame/);
});
