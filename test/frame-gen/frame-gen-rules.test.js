'use strict';

// lib/frame-gen/frame-gen-rules.js — the pure rules of frame generation: launcher readiness, the game's display, the PC-game FPS cap.

const test = require('node:test');
const assert = require('node:assert/strict');
const { appReady, frameGenDisplay, fpsCapEnv } = require('../../lib/frame-gen/frame-gen-rules.js');

const DLL = '/home/u/.local/share/Steam/steamapps/common/Lossless Scaling/Lossless.dll';

test('appReady — host 2.x + DLL; flatpak also needs the extension + DLL visibility; a known renderer must be Vulkan', () => {
    assert.equal(appReady({ version: 2 }, DLL, null), true);
    assert.equal(appReady({ version: 1 }, DLL, null), false);
    assert.equal(appReady({ version: 2 }, null, null), false);
    assert.equal(appReady({ version: 2 }, DLL, { layerInstalled: true, dllVisible: true }), true);
    assert.equal(appReady({ version: 2 }, DLL, { layerInstalled: true, dllVisible: false }), false);
    assert.equal(appReady({ version: 2 }, DLL, { layerInstalled: true, dllVisible: true, error: true }), false);
    // the renderer: not Vulkan / unsupported blocks, unknown (null, a custom source) does not
    assert.equal(appReady({ version: 2 }, DLL, null, { supported: true, ok: true }), true);
    assert.equal(appReady({ version: 2 }, DLL, null, { supported: true, ok: false }), false);
});

test('frameGenDisplay — the primary active output with a known refresh rate; none → null', () => {
    const mons = [
        { name: 'DP-3', refresh: 120, active: false, priority: 0 },
        { name: 'DP-1', refresh: 144, active: true, priority: 2 },
        { name: 'HDMI-A-1', refresh: 59.94, active: true, priority: 1 },
    ];
    assert.deepEqual(frameGenDisplay(mons), { name: 'HDMI-A-1', refresh: 59.94 });
    // priority 0 (unknown) sorts after a real priority
    assert.deepEqual(frameGenDisplay([{ name: 'A', refresh: 60, active: true, priority: 0 }, { name: 'B', refresh: 120, active: true, priority: 3 }]),
        { name: 'B', refresh: 120 });
    assert.equal(frameGenDisplay([{ name: 'A', refresh: null, active: true, priority: 1 }]), null);
    assert.equal(frameGenDisplay(null), null);
});

test('fpsCapEnv — base FPS = refresh ÷ multiplier for DXVK + vkd3d-proton; unknown display / off → none', () => {
    assert.deepEqual(fpsCapEnv({ refresh: 120 }, 2), { DXVK_FRAME_RATE: '60', VKD3D_FRAME_RATE: '60' });
    assert.deepEqual(fpsCapEnv({ refresh: 143.98 }, 3), { DXVK_FRAME_RATE: '48', VKD3D_FRAME_RATE: '48' });
    assert.deepEqual(fpsCapEnv(null, 2), {});
    assert.deepEqual(fpsCapEnv({ refresh: 0 }, 2), {});
    assert.deepEqual(fpsCapEnv({ refresh: 60 }, 0), {});
});
