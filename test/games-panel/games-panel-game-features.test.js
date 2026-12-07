'use strict';

// renderer/games-panel/games-panel-game-features.js — which per-game launch features a source takes + the per-game key.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const f = requireRenderer('games-panel/games-panel-game-features.js');

test('launch options: path-based sources only; env features (frame generation, overlay) add Heroic + Steam + the `freshEnv` sources', () => {
    for (const kind of ['retroarch', 'custom', 'pcsx2']) assert.ok(f.gameOptionsSupported(kind), kind);
    for (const kind of ['rpcs3', 'recomplauncher', 'heroic', 'steam', 'lutris']) assert.ok(!f.gameOptionsSupported(kind), kind);
    for (const kind of ['retroarch', 'custom', 'pcsx2', 'heroic', 'steam', 'recomplauncher']) assert.ok(f.gameEnvFeaturesSupported(kind), kind);
    assert.ok(!f.gameEnvFeaturesSupported('rpcs3'), 'an `idLaunch` source without `freshEnv`');
    assert.ok(!f.gameEnvFeaturesSupported('lutris'));
});

test('gameOptionsKey — the ROM path for RetroArch, the favorite key otherwise', () => {
    assert.equal(f.gameOptionsKey({ kind: 'retroarch', params: { path: '/r/a.sfc' } }), 'retroarch-rom:/r/a.sfc');
    assert.equal(f.gameOptionsKey({ kind: 'retroarch', params: {} }), '');
    assert.equal(f.gameOptionsKey({ kind: 'recomplauncher', key: 'recomplauncher-game-totk' }), 'recomplauncher-game-totk');
    assert.equal(f.gameOptionsKey(null), '');
});
