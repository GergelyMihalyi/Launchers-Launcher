'use strict';

// lib/flatpak/flatpak-vulkan-layer.js — a flatpak Vulkan-layer extension: the runtime metadata parser, the branch check, the
// installed check and the install (on a fake exec / run).

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    parseVulkanLayerBranch, parseVulkanLayerBranches, isFlatpakBranch, createVulkanLayerExtension,
} = require('../../lib/flatpak/flatpak-vulkan-layer.js');

// Real shapes (machine, 2026-12-02): freedesktop 26.08 has spaces around `=`, the KDE runtime has none.
const FDO_META = `[Runtime]\nname=org.freedesktop.Platform\n\n[Extension org.freedesktop.Platform.GL]\nversion=1.4\n\n`
    + `[Extension org.freedesktop.Platform.VulkanLayer]\nversion = 26.08\ndirectory = lib/extensions/vulkan\n`;
const KDE_META = `[Runtime]\nname=org.kde.Platform\n[Extension org.freedesktop.Platform.VulkanLayer]\nversion=25.08\ndirectory=lib/extensions/vulkan\n`;

test('parseVulkanLayerBranch — both spacings, `versions` list, other sections ignored, missing → null', () => {
    assert.equal(parseVulkanLayerBranch(FDO_META), '26.08');
    assert.equal(parseVulkanLayerBranch(KDE_META), '25.08');
    assert.equal(parseVulkanLayerBranch('[Extension org.freedesktop.Platform.VulkanLayer]\nversions=24.08;23.08\n'), '24.08');
    assert.equal(parseVulkanLayerBranch('[Extension org.freedesktop.Platform.GL]\nversion=1.4\n'), null);
    assert.deepEqual(parseVulkanLayerBranches(''), []);
});

test('isFlatpakBranch', () => {
    assert.ok(isFlatpakBranch('25.08') && isFlatpakBranch('stable'));
    for (const bad of ['', '--user', '25.08 x', 'a/b', null, 5]) assert.equal(isFlatpakBranch(bad), false, String(bad));
});

test('createVulkanLayerExtension — ref, the runtime\'s branch, installed check, install args', async () => {
    const calls = [];
    const exec = async (cmd, args) => {
        calls.push(args.join(' '));
        if (args[1] === '--show-runtime') return { stdout: 'org.kde.Platform/x86_64/6.10\n' };
        if (args[1] === '--show-metadata') return { stdout: KDE_META };
        if (args[1] === 'org.freedesktop.Platform.VulkanLayer.MangoHud//25.08') return { stdout: '' };
        throw new Error('not installed');
    };
    const runs = [];
    const run = async (args) => { runs.push(args); return { code: 0, out: '' }; };
    const ext = createVulkanLayerExtension({ extension: 'org.freedesktop.Platform.VulkanLayer.MangoHud', tag: 't', exec, run });
    assert.equal(ext.ref('25.08'), 'org.freedesktop.Platform.VulkanLayer.MangoHud//25.08');
    assert.equal(await ext.branchFor('net.pcsx2.PCSX2'), '25.08');
    assert.equal(await ext.installed('25.08'), true);
    assert.equal(await ext.installed('26.08'), false);
    assert.deepEqual(await ext.install('25.08'), { ok: true });
    assert.deepEqual(runs[1], ['install', '--user', '--noninteractive', 'flathub', 'org.freedesktop.Platform.VulkanLayer.MangoHud//25.08']);
    assert.equal((await ext.install('--user')).ok, false);
    assert.equal(runs.length, 2);
});

test('createVulkanLayerExtension — branchFor: concurrent asks share one query, a runtime\'s metadata is read once', async () => {
    const calls = [];
    const exec = async (cmd, args) => {
        calls.push(args[1]);
        if (args[1] === '--show-runtime') return { stdout: 'org.kde.Platform/x86_64/6.10\n' };
        return { stdout: KDE_META };
    };
    const ext = createVulkanLayerExtension({ extension: 'org.freedesktop.Platform.VulkanLayer.MangoHud', tag: 't', exec, run: async () => ({ code: 0, out: '' }) });
    assert.deepEqual(await Promise.all([ext.branchFor('a.b.C'), ext.branchFor('a.b.C')]), ['25.08', '25.08']);
    assert.deepEqual(calls, ['--show-runtime', '--show-metadata']);
    assert.equal(await ext.branchFor('d.e.F'), '25.08');
    assert.deepEqual(calls, ['--show-runtime', '--show-metadata', '--show-runtime'], 'the same runtime: no second metadata read');
});
