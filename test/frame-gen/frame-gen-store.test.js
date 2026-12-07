'use strict';

// lib/frame-gen/frame-gen-store.js — per-game multiplier + light mode in the config.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createFrameGenStore } = require('../../lib/frame-gen/frame-gen-store.js');

function fakeConfig(initial = {}) {
    const data = { ...initial };
    return { get: (k, fb) => (k in data ? JSON.parse(JSON.stringify(data[k])) : fb), set: (k, v) => { data[k] = v; }, data };
}

test('set / get / off removes the entry', () => {
    const config = fakeConfig();
    const store = createFrameGenStore(config);
    assert.deepEqual(store.setMultiplier('pcsx2-game-abc', 3), { ok: true, multiplier: 3 });
    assert.equal(store.multiplierFor('pcsx2-game-abc'), 3);
    assert.deepEqual(store.setMultiplier('pcsx2-game-abc', 0), { ok: true, multiplier: 0 });
    assert.deepEqual(config.data.frameGenGames, {});
    assert.equal(store.multiplierFor('pcsx2-game-abc'), 0);
});

test('invalid key / multiplier; a hand-broken stored map is filtered', () => {
    const store = createFrameGenStore(fakeConfig({ frameGenGames: { a: 2, b: 7, c: 'x', d: '4' } }));
    assert.deepEqual(store.games(), { a: 2, d: 4 });
    assert.equal(store.setMultiplier('', 2).ok, false);
    assert.equal(store.setMultiplier(42, 2).ok, false);
    assert.deepEqual(store.setMultiplier('a', 9), { ok: true, multiplier: 0 }, 'an invalid multiplier = off');
    assert.equal(createFrameGenStore(fakeConfig({ frameGenGames: [1, 2] })).multiplierFor('0'), 0);
});

test('light mode — strictly boolean', () => {
    const config = fakeConfig();
    const store = createFrameGenStore(config);
    assert.equal(store.performance(), false);
    store.setPerformance(true);
    assert.equal(store.performance(), true);
    store.setPerformance('yes');
    assert.equal(config.data.frameGenPerformance, false);
});

test('FPS cap per game: on by default, only "off" is stored; on again removes the entry; invalid input refused', () => {
    const config = fakeConfig();
    const store = createFrameGenStore(config);
    assert.equal(store.fpsCapFor('heroic-game-X'), true);
    assert.deepEqual(store.setFpsCap('heroic-game-X', false), { ok: true, on: false });
    assert.deepEqual(config.data.frameGenFpsCap, { 'heroic-game-X': false });
    assert.equal(store.fpsCapFor('heroic-game-X'), false);
    assert.deepEqual(store.setFpsCap('heroic-game-X', true), { ok: true, on: true });
    assert.deepEqual(config.data.frameGenFpsCap, {});
    assert.equal(store.setFpsCap('', false).ok, false);
    assert.equal(store.setFpsCap('k', 'no').ok, false);
    assert.equal(createFrameGenStore(fakeConfig({ frameGenFpsCap: [1] })).fpsCapFor('k'), true, 'a broken value → the default');
});

test('flow scale per game: 1 by default, only a non-default value is stored; invalid input refused', () => {
    const config = fakeConfig();
    const store = createFrameGenStore(config);
    assert.equal(store.flowScaleFor('duckstation-game-A'), 1);
    assert.deepEqual(store.setFlowScale('duckstation-game-A', 0.5), { ok: true, flowScale: 0.5 });
    assert.deepEqual(config.data.frameGenFlowScale, { 'duckstation-game-A': 0.5 });
    assert.equal(store.flowScaleFor('duckstation-game-A'), 0.5);
    assert.deepEqual(store.setFlowScale('duckstation-game-A', 1), { ok: true, flowScale: 1 });
    assert.deepEqual(config.data.frameGenFlowScale, {});
    for (const bad of [0.3, 0, 2, '0.5', null, true]) assert.equal(store.setFlowScale('k', bad).ok, false, String(bad));
    assert.equal(store.setFlowScale('', 0.5).ok, false);
    const broken = createFrameGenStore(fakeConfig({ frameGenFlowScale: { a: 0.3, b: 0.75, '': 0.5 } }));
    assert.equal(broken.flowScaleFor('a'), 1, 'an invalid stored value → the default');
    assert.equal(broken.flowScaleFor('b'), 0.75);
    assert.equal(createFrameGenStore(fakeConfig({ frameGenFlowScale: [1] })).flowScaleFor('k'), 1);
});
