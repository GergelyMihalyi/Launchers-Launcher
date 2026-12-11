'use strict';

// lib/frame-gen/lsfg-flatpak.js — the sandbox check and the extension install of lsfg-vk (the shared VulkanLayer branch parser:
// test/flatpak/flatpak-vulkan-layer.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLsfgFlatpak } = require('../../lib/frame-gen/lsfg-flatpak.js');

// Real shapes (machine, 2026-12-02): freedesktop 26.08 has spaces around `=`, the KDE runtime has none.
const FDO = `[Runtime]\nname=org.freedesktop.Platform\n\n[Extension org.freedesktop.Platform.GL]\nversion=1.4\n\n`
    + `[Extension org.freedesktop.Platform.VulkanLayer]\nversion = 26.08\ndirectory = lib/extensions/vulkan\n`;
const KDE = `[Runtime]\nname=org.kde.Platform\n[Extension org.freedesktop.Platform.VulkanLayer]\nversion=25.08\ndirectory=lib/extensions/vulkan\n`;

function fakeExec({ installed = new Set(), runtime = 'org.kde.Platform/x86_64/6.10', metadata = KDE } = {}) {
    const calls = [];
    const exec = async (cmd, args) => {
        calls.push(args.join(' '));
        if (args[1] === '--show-runtime') return { stdout: `${runtime}\n` };
        if (args[1] === '--show-metadata') return { stdout: metadata };
        if (args[0] === 'info' && installed.has(args[1])) return { stdout: '' };
        throw new Error('not installed');
    };
    return { exec, calls };
}
const env = () => ({ home: '/home/u', runtimeDir: '/run/user/1000' });
const DLL = '/home/u/.local/share/Steam/steamapps/common/Lossless Scaling/Lossless.dll';

test('checkApp — the runtime\'s branch, extension missing, DLL folder not visible', async () => {
    const { exec } = fakeExec();
    const lf = createLsfgFlatpak({ exec, readFilesystems: async () => ['xdg-download'], sandboxEnv: env });
    assert.deepEqual(await lf.checkApp('net.pcsx2.PCSX2', DLL),
        { appId: 'net.pcsx2.PCSX2', branch: '25.08', layerInstalled: false, dllVisible: false });
});

test('checkApp — extension installed + `home` permission → ready parts; no DLL → dllVisible null', async () => {
    const { exec } = fakeExec({ installed: new Set(['org.freedesktop.Platform.VulkanLayer.lsfgvk//25.08']) });
    const lf = createLsfgFlatpak({ exec, readFilesystems: async () => ['home'], sandboxEnv: env });
    const r = await lf.checkApp('net.pcsx2.PCSX2', DLL);
    assert.equal(r.layerInstalled, true);
    assert.equal(r.dllVisible, true);
    assert.equal((await lf.checkApp('net.pcsx2.PCSX2', null)).dllVisible, null);
});

test('checkApp — a failing query → `error`, no throw', async () => {
    const lf = createLsfgFlatpak({ exec: async () => { throw new Error('boom'); }, readFilesystems: async () => [], sandboxEnv: env });
    const r = await lf.checkApp('x.y.Z', DLL);
    assert.equal(r.error, true);
    assert.equal(r.layerInstalled, false);
});

test('installLayer — remote-add then `install --user` of the ref; failure gives the error; bad branch → no call', async () => {
    const runs = [];
    const okRun = async (args) => { runs.push(args); return { code: 0, out: '' }; };
    const lf = createLsfgFlatpak({ run: okRun });
    assert.deepEqual(await lf.installLayer('26.08'), { ok: true });
    assert.deepEqual(runs[0].slice(0, 3), ['remote-add', '--user', '--if-not-exists']);
    assert.deepEqual(runs[1], ['install', '--user', '--noninteractive', 'flathub', 'org.freedesktop.Platform.VulkanLayer.lsfgvk//26.08']);

    const failRun = async (args) => (args[0] === 'install' ? { code: 1, out: 'error: No remote refs found similar to ‘x’' } : { code: 0, out: '' });
    const res = await createLsfgFlatpak({ run: failRun }).installLayer('26.08');
    assert.equal(res.ok, false);
    assert.match(res.error, /No remote refs/);

    runs.length = 0;
    assert.equal((await lf.installLayer('--user')).ok, false);
    assert.equal(runs.length, 0);
});
