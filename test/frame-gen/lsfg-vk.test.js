'use strict';

// lib/frame-gen/lsfg-vk.js — host layer detection, the user's Lossless Scaling DLL, the env-only launch environment.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
    detectLayer, findLosslessInstall, findLosslessLogo, frameGenEnv, sameFrameGenEnv, normalizeMultiplier, normalizeFlowScale, flowScaleEnvValue, parseInstallDir, implicitLayerDirs,
} = require('../../lib/frame-gen/lsfg-vk.js');

const HOME = '/home/u';

test('detectLayer — 2.x wins over 1.x, user-local folder found, nothing → null', () => {
    const v1 = '/usr/share/vulkan/implicit_layer.d/VkLayer_LS_frame_generation.json';
    const v2 = path.join(HOME, '.local/share/vulkan/implicit_layer.d/VkLayer_LSFGVK_frame_generation.json');
    assert.deepEqual(detectLayer({ home: HOME, exists: (p) => p === v1 }), { version: 1, manifest: v1 });
    assert.deepEqual(detectLayer({ home: HOME, exists: (p) => p === v1 || p === v2 }), { version: 2, manifest: v2 });
    assert.deepEqual(detectLayer({ home: HOME, exists: () => false }), { version: null, manifest: null });
    assert.equal(implicitLayerDirs(HOME)[0], path.join(HOME, '.local/share/vulkan/implicit_layer.d'));
});

test('findLosslessInstall().dll — every Steam library, the manifest installdir, real path', () => {
    const files = {
        '/s/steamapps/libraryfolders.vdf': '"libraryfolders" { "0" { "path" "/s" } "1" { "path" "/mnt/games" } }',
        '/mnt/games/steamapps/appmanifest_993090.acf': '"AppState" { "appid" "993090" "installdir" "LS Beta" }',
    };
    const existing = new Set(['/mnt/games/steamapps/common/LS Beta/Lossless.dll']);
    const io = {
        readFile: (p) => { if (p in files) return files[p]; throw new Error('ENOENT'); },
        exists: (p) => existing.has(p),
        realpath: (p) => p.replace('/mnt/games', '/data/games'),
    };
    assert.equal(findLosslessInstall('/s', io).dll, '/data/games/steamapps/common/LS Beta/Lossless.dll');
});

test('findLosslessInstall().dll — the "lsfg-vk" beta branch\'s lsfg-vk.dll wins over Lossless.dll', () => {
    const dir = '/s/steamapps/common/Lossless Scaling';
    const existing = new Set([`${dir}/Lossless.dll`, `${dir}/lsfg-vk.dll`]);
    const io = { readFile: () => { throw new Error('ENOENT'); }, exists: (p) => existing.has(p), realpath: (p) => p };
    assert.equal(findLosslessInstall('/s', io).dll, `${dir}/lsfg-vk.dll`);
    existing.delete(`${dir}/lsfg-vk.dll`);
    assert.equal(findLosslessInstall('/s', io).dll, `${dir}/Lossless.dll`);
});

test('findLosslessInstall().dll — no libraryfolders.vdf / no manifest → the default folder in the root; missing → null', () => {
    const io = {
        readFile: () => { throw new Error('ENOENT'); },
        exists: (p) => p === '/s/steamapps/common/Lossless Scaling/Lossless.dll',
        realpath: (p) => p,
    };
    assert.equal(findLosslessInstall('/s', io).dll, '/s/steamapps/common/Lossless Scaling/Lossless.dll');
    assert.equal(findLosslessInstall('/s', { ...io, exists: () => false }).dll, null);
});

test('parseInstallDir', () => {
    assert.equal(parseInstallDir('"installdir"\t\t"Lossless Scaling"'), 'Lossless Scaling');
    assert.equal(parseInstallDir('nothing'), null);
});

test('normalizeMultiplier — only 2/3/4, anything else is off', () => {
    assert.equal(normalizeMultiplier(2), 2);
    assert.equal(normalizeMultiplier('3'), 3);
    for (const bad of [0, 1, 5, -2, 'x', null, undefined, 2.5]) assert.equal(normalizeMultiplier(bad), 0);
});

test('sameFrameGenEnv — only the `LSFGVK_*` entries compared, order-free; on vs off and another value differ', () => {
    const fg2 = frameGenEnv({ multiplier: 2, dllPath: '/d/Lossless.dll' });
    assert.equal(sameFrameGenEnv({ HOME: '/h', ...fg2 }, { ...fg2, MANGOHUD: '1' }), true);
    assert.equal(sameFrameGenEnv({ HOME: '/h' }, undefined), true, 'off on both sides');
    assert.equal(sameFrameGenEnv(fg2, {}), false, 'on vs off');
    assert.equal(sameFrameGenEnv({}, fg2), false, 'off vs on');
    assert.equal(sameFrameGenEnv(fg2, frameGenEnv({ multiplier: 3, dllPath: '/d/Lossless.dll' })), false);
    assert.equal(sameFrameGenEnv(fg2, frameGenEnv({ multiplier: 2, dllPath: '/d/Lossless.dll', flowScale: 0.5 })), false);
});

test('frameGenEnv — env-only lsfg-vk 2.x names; off → empty', () => {
    assert.deepEqual(frameGenEnv({ multiplier: 0, dllPath: '/d/Lossless.dll' }), {});
    assert.deepEqual(frameGenEnv({ multiplier: 3, dllPath: '/d/Lossless.dll' }),
        { LSFGVK_ENV: '1', LSFGVK_MULTIPLIER: '3', LSFGVK_DLL_PATH: '/d/Lossless.dll' });
    assert.deepEqual(frameGenEnv({ multiplier: 2, performance: true }),
        { LSFGVK_ENV: '1', LSFGVK_MULTIPLIER: '2', LSFGVK_PERFORMANCE_MODE: '1' });
});

test('normalizeFlowScale — only the offered values, anything else is the default (1)', () => {
    for (const ok of [1, 0.75, 0.5, 0.25]) assert.equal(normalizeFlowScale(ok), ok);
    assert.equal(normalizeFlowScale('0.5'), 0.5);
    for (const bad of [0, 0.2, 0.8, 1.5, 'x', null, undefined]) assert.equal(normalizeFlowScale(bad), 1);
});

test('flow scale env — no decimal point (the game\'s locale may use a decimal comma), the default is never sent', () => {
    assert.equal(flowScaleEnvValue(0.75), '75e-2');
    assert.equal(flowScaleEnvValue(0.5), '50e-2');
    assert.equal(flowScaleEnvValue(0.25), '25e-2');
    assert.equal(Number(flowScaleEnvValue(0.75)), 0.75);
    assert.equal(frameGenEnv({ multiplier: 2, flowScale: 0.5 }).LSFGVK_FLOW_SCALE, '50e-2');
    assert.equal('LSFGVK_FLOW_SCALE' in frameGenEnv({ multiplier: 2, flowScale: 1 }), false);
    assert.equal('LSFGVK_FLOW_SCALE' in frameGenEnv({ multiplier: 2, flowScale: 0.3 }), false, 'an invalid value → the default');
    assert.deepEqual(frameGenEnv({ multiplier: 0, flowScale: 0.5 }), {}, 'off → nothing');
    for (const v of Object.values(frameGenEnv({ multiplier: 4, performance: true, flowScale: 0.25, dllPath: '/d/x.dll' }))) {
        assert.ok(!/^\d+[.,]\d/.test(v), `no decimal separator in ${v}`);
    }
});

test('findLosslessLogo — the Steam cache\'s logo.png (new per-app folder first, then the old flat name), else null', () => {
    const cache = '/s/appcache/librarycache';
    assert.equal(findLosslessLogo('/s', (p) => p === `${cache}/993090/logo.png` || p === `${cache}/993090_logo.png`), `${cache}/993090/logo.png`);
    assert.equal(findLosslessLogo('/s', (p) => p === `${cache}/993090_logo.png`), `${cache}/993090_logo.png`);
    assert.equal(findLosslessLogo('/s', () => false), null);
});
