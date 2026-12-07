'use strict';

// lib/frame-gen/zink-fps-limit.js — a Zink game with frame generation: the output FPS cap through MangoHud's fps_limit.

const test = require('node:test');
const assert = require('node:assert/strict');
const { withZinkFpsLimit } = require('../../lib/frame-gen/zink-fps-limit.js');

const ZINK_FG = { MESA_LOADER_DRIVER_OVERRIDE: 'zink', LSFGVK_ENV: '1', LSFGVK_MULTIPLIER: '2', DXVK_FRAME_RATE: '60' };

test('not a Zink game / no cap / no frame generation → the env unchanged', () => {
    for (const env of [
        { LSFGVK_MULTIPLIER: '2', DXVK_FRAME_RATE: '60' },
        { MESA_LOADER_DRIVER_OVERRIDE: 'zink', LSFGVK_MULTIPLIER: '2' },
        { MESA_LOADER_DRIVER_OVERRIDE: 'zink', DXVK_FRAME_RATE: '60' },
        { MESA_LOADER_DRIVER_OVERRIDE: 'zink', LSFGVK_MULTIPLIER: '2', DXVK_FRAME_RATE: '0' },
        {},
    ]) {
        const r = withZinkFpsLimit(env);
        assert.equal(r.env, env);
        assert.equal(r.fpsLimit, null);
    }
});

test('MangoHud off → its layer on hidden, only the limit (base × multiplier)', () => {
    const r = withZinkFpsLimit(ZINK_FG);
    assert.equal(r.fpsLimit, 120);
    assert.deepEqual(r.env, { ...ZINK_FG, MANGOHUD: '1', MANGOHUD_CONFIG: 'no_display,fps_limit=120' });
    assert.equal(ZINK_FG.MANGOHUD, undefined); // the input is not mutated
    assert.equal(withZinkFpsLimit({ ...ZINK_FG, LSFGVK_MULTIPLIER: '3', DXVK_FRAME_RATE: '40' }).fpsLimit, 120);
    assert.equal(withZinkFpsLimit({ ...ZINK_FG, MANGOHUD: '0' }).env.MANGOHUD_CONFIG, 'no_display,fps_limit=120');
});

test('MangoHud on → the overlay\'s own look kept, the limit appended', () => {
    const r = withZinkFpsLimit({ ...ZINK_FG, MANGOHUD: '1', MANGOHUD_CONFIG: 'fps,gpu_stats=0' });
    assert.equal(r.env.MANGOHUD_CONFIG, 'fps,gpu_stats=0,fps_limit=120');
    assert.equal(withZinkFpsLimit({ ...ZINK_FG, MANGOHUD: '1' }).env.MANGOHUD_CONFIG, 'fps_limit=120');
});

test('an fps_limit already in the config → left alone', () => {
    const env = { ...ZINK_FG, MANGOHUD: '1', MANGOHUD_CONFIG: 'fps,fps_limit=90' };
    assert.deepEqual(withZinkFpsLimit(env), { env, fpsLimit: null });
});
