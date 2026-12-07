'use strict';

// lib/mangohud/mangohud-host.js — the host layer detection and the launch env.

const test = require('node:test');
const assert = require('node:assert/strict');
const { detectMangohudLayer, hostGlShimInstalled, mangohudEnv, MANGOHUD_GL_SHIM, mangohudAppReady } = require('../../lib/mangohud/mangohud-host.js');
const { normalizeMangohudSettings } = require('../../lib/mangohud/mangohud-layout.js');

test('detect — the 64-bit manifest in any implicit-layer folder; the 32-bit one alone is not enough', () => {
    const dirs = (map) => (dir) => { if (map[dir]) return map[dir]; throw new Error('ENOENT'); };
    const hit = detectMangohudLayer({ home: '/h', readdir: dirs({ '/usr/share/vulkan/implicit_layer.d': ['MangoHud.x86.json', 'MangoHud.x86_64.json'] }) });
    assert.deepEqual(hit, { installed: true, manifest: '/usr/share/vulkan/implicit_layer.d/MangoHud.x86_64.json' });
    assert.equal(detectMangohudLayer({ home: '/h', readdir: dirs({ '/h/.local/share/vulkan/implicit_layer.d': ['MangoHud.json'] }) }).installed, true);
    assert.equal(detectMangohudLayer({ home: '/h', readdir: dirs({ '/etc/vulkan/implicit_layer.d': ['MangoHud.x86.json'] }) }).installed, false);
});

test('env — MANGOHUD=1 + the config string', () => {
    const env = mangohudEnv(normalizeMangohudSettings({ preset: 'fps' }));
    assert.equal(env.MANGOHUD, '1');
    assert.match(env.MANGOHUD_CONFIG, /fps_only$/);
});

test('the OpenGL shim — an append in the env only when asked; found in any distro folder', () => {
    const s = normalizeMangohudSettings({});
    assert.equal(mangohudEnv(s)['LD_PRELOAD+'], undefined);
    assert.equal(mangohudEnv(s, { glShim: true })['LD_PRELOAD+'], MANGOHUD_GL_SHIM);
    assert.equal(MANGOHUD_GL_SHIM, '/usr/$LIB/mangohud/libMangoHud_shim.so'); // `$LIB` for ld.so, as the `mangohud` command has it
    assert.equal(hostGlShimInstalled((f) => f === '/usr/lib/x86_64-linux-gnu/mangohud/libMangoHud_shim.so'), true);
    assert.equal(hostGlShimInstalled(() => false), false);
});

test('mangohudAppReady — host layer or the flatpak extension; a known renderer must be Vulkan, an unknown one does not block', () => {
    const vk = { supported: true, ok: true };
    assert.equal(mangohudAppReady({ installed: true }, null, vk), true);
    assert.equal(mangohudAppReady({ installed: false }, null, vk), false);
    assert.equal(mangohudAppReady({ installed: false }, { layerInstalled: true }, vk), true);
    assert.equal(mangohudAppReady({ installed: true }, null, null), true); // a custom ROM source: renderer unknown
});
