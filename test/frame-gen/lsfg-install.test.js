'use strict';

// lib/frame-gen/lsfg-install.js — the pinned lsfg-vk 2.x install (download → sha256 → entry check → writability → unpack) and the 1.x leftovers.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { tmpDir, withTempHome, writeFile } = require('../helpers/fs.js');
const {
    LSFG_VK_RELEASE, checkArchiveEntries, unwritableDirs, findLegacyLayers, manifestLibrary, createLsfgInstaller,
} = require('../../lib/frame-gen/lsfg-install.js');

const LISTING = './\n./bin/\n./bin/lsfg-vk-cli\n./lib/liblsfg-vk-layer.so\n./share/vulkan/implicit_layer.d/VkLayer_LSFGVK_frame_generation.json\n';

test('the pinned release is an https URL with a sha256', () => {
    assert.match(LSFG_VK_RELEASE.url, /^https:\/\/builds\.lsfg-vk\.dev\/lsfg-vk-2\.[\d.]+\.tar\.xz$/);
    assert.match(LSFG_VK_RELEASE.sha256, /^[0-9a-f]{64}$/);
});

test('checkArchiveEntries — only bin/ lib/ share/, no absolute path, no ..', () => {
    assert.deepEqual(checkArchiveEntries(LISTING), { ok: true, files: [
        'bin/lsfg-vk-cli', 'lib/liblsfg-vk-layer.so', 'share/vulkan/implicit_layer.d/VkLayer_LSFGVK_frame_generation.json',
    ] });
    assert.deepEqual(checkArchiveEntries('./bin/x\n/etc/passwd\n'), { ok: false, bad: '/etc/passwd' });
    assert.deepEqual(checkArchiveEntries('./lib/../../.bashrc\n'), { ok: false, bad: './lib/../../.bashrc' });
    assert.deepEqual(checkArchiveEntries('./etc/x\n'), { ok: false, bad: './etc/x' });
    assert.deepEqual(checkArchiveEntries('./\n'), { ok: false, bad: '(empty)' });
});

test('unwritableDirs — the nearest existing folder of each target, or an existing read-only file', () => {
    const exists = (p) => ['/h/.local', '/h/.local/lib', '/h/.local/bin/x'].includes(p);
    const writable = (p) => p !== '/h/.local/lib' && p !== '/h/.local/bin/x';
    assert.deepEqual(unwritableDirs(['lib/a.so', 'share/vulkan/m.json', 'bin/x'], '/h/.local', { exists, writable }), ['/h/.local/lib', '/h/.local/bin/x']);
});

test('findLegacyLayers + manifestLibrary — user vs system scope, the library next to the manifest', () => {
    withTempHome((home) => {
        const dir = path.join(home, '.local', 'share', 'vulkan', 'implicit_layer.d');
        writeFile(dir, 'VkLayer_LS_frame_generation.json', JSON.stringify({ layer: { library_path: '../../../lib/liblsfg-vk.so' } }));
        const found = findLegacyLayers({ home, exists: (p) => p.startsWith(home) ? fs.existsSync(p) : p === '/usr/share/vulkan/implicit_layer.d/VkLayer_LS_frame_generation.json' });
        assert.deepEqual(found.map((f) => f.scope), ['user', 'system']);
        assert.equal(manifestLibrary(found[0].manifest), path.join(home, '.local', 'lib', 'liblsfg-vk.so'));
        assert.equal(manifestLibrary('/nope.json'), null);
    });
});

function fakeTarball(content) {
    return { content, sha256: crypto.createHash('sha256').update(content).digest('hex') };
}

test('install — download → checksum → listing → unpack into the prefix; a bad checksum stops before tar', async () => {
    const prefix = tmpDir();
    const cacheDir = tmpDir();
    const ball = fakeTarball('fake');
    let calls = [];
    const make = (sha256) => createLsfgInstaller({
        log: () => {}, prefix, cacheDir, release: { ...LSFG_VK_RELEASE, sha256 },
        download: async (url, dest) => { fs.writeFileSync(dest, ball.content); return { ok: true, status: 200 }; },
        exec: async (cmd, args) => { calls.push([cmd, ...args.filter((a) => !a.endsWith('.tar.xz'))]); return { stdout: args[0] === '-tJf' ? LISTING : '' }; },
    });
    assert.deepEqual(await make('0'.repeat(64)).install(), { ok: false, error: 'checksum' });
    assert.deepEqual(calls, [], 'tar never runs on a bad checksum');
    assert.equal(fs.readdirSync(cacheDir).length, 0, 'the downloaded file is removed');

    assert.deepEqual(await make(ball.sha256).install(), { ok: true, version: LSFG_VK_RELEASE.version });
    assert.deepEqual(calls, [['tar', '-tJf'], ['tar', '-xJf', '-C', prefix, '--no-same-owner', '--no-overwrite-dir']]);
    assert.equal(fs.readdirSync(cacheDir).length, 0);

    calls = [];
    const bad = createLsfgInstaller({
        log: () => {}, prefix, cacheDir, release: { ...LSFG_VK_RELEASE, sha256: ball.sha256 },
        download: async (url, dest) => { fs.writeFileSync(dest, ball.content); return { ok: true, status: 200 }; },
        exec: async (cmd, args) => { calls.push(args[0]); return { stdout: './bin/x\n/etc/evil\n' }; },
    });
    assert.deepEqual(await bad.install(), { ok: false, error: 'archive' });
    assert.deepEqual(calls, ['-tJf'], 'a rejected listing is never unpacked');
});

test('install — download failure', async () => {
    const inst = createLsfgInstaller({ log: () => {}, prefix: tmpDir(), cacheDir: tmpDir(), download: async () => ({ ok: false, status: 404 }) });
    assert.deepEqual(await inst.install(), { ok: false, error: 'download' });
});

test('removeLegacy — user files deleted (only under home); a system manifest without an lsfg package → manual', async () => {
    await withTempHome(async (home) => {
        const dir = path.join(home, '.local', 'share', 'vulkan', 'implicit_layer.d');
        writeFile(dir, 'VkLayer_LS_frame_generation.json', JSON.stringify({ layer: { library_path: '../../../lib/liblsfg-vk.so' } }));
        writeFile(path.join(home, '.local', 'lib'), 'liblsfg-vk.so', 'x');
        const packages = {
            detectDistro: () => 'fedora', readOsRelease: () => '', hasCommand: async () => true,
            ownerQuery: () => ({ cmd: 'rpm', args: [] }), parseOwner: () => 'mesa-vulkan-drivers', removeCommand: () => { throw new Error('must not run'); },
        };
        const inst = createLsfgInstaller({ log: () => {}, packages, exec: async () => ({ stdout: 'mesa-vulkan-drivers\n' }) });
        const res = await inst.removeLegacy([
            { manifest: path.join(dir, 'VkLayer_LS_frame_generation.json'), scope: 'user' },
            { manifest: '/usr/share/vulkan/implicit_layer.d/VkLayer_LS_frame_generation.json', scope: 'system' },
        ]);
        assert.equal(res.ok, false);
        assert.deepEqual(res.manual, ['/usr/share/vulkan/implicit_layer.d/VkLayer_LS_frame_generation.json']);
        assert.equal(fs.existsSync(path.join(home, '.local', 'lib', 'liblsfg-vk.so')), false);
        assert.equal(fs.existsSync(path.join(dir, 'VkLayer_LS_frame_generation.json')), false);
    });
});
