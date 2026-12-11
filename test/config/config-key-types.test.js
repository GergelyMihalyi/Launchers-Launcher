'use strict';

// lib/config/config-key-types.js — the top-level schema table of config.json and the pure normalization on it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeConfigObject } = require('../../lib/config/config-key-types.js');

test('normalizeConfigObject — drops a known key of the wrong type, keeps the right one', () => {
    const { config: out, dropped } = normalizeConfigObject({
        display: 'DP-3',                 // string instead of { } -> drop
        launcherOrder: { steam: 1 },     // object instead of [] -> drop
        theme: { theme: 'oled' },        // OK
        setupDone: true,                 // OK
        _migratedFrom: { files: ['x'] }, // unknown key -> untouched
    });
    assert.deepEqual(dropped.sort(), ['display', 'launcherOrder']);
    assert.deepEqual(out, {
        theme: { theme: 'oled' },
        setupDone: true,
        _migratedFrom: { files: ['x'] },
    });
});

test('normalizeConfigObject — number key: a finite number stays, string / NaN / null dropped', () => {
    const { config: out, dropped } = normalizeConfigObject({
        idleTimeout: 10, volumeStep: '5', volumeMax: NaN, tvExitHold: null,
    });
    assert.deepEqual(dropped.sort(), ['tvExitHold', 'volumeMax', 'volumeStep']);
    assert.deepEqual(out, { idleTimeout: 10 });
});

test('normalizeConfigObject — mainController null is valid (not dropped)', () => {
    const { dropped } = normalizeConfigObject({ mainController: null });
    assert.deepEqual(dropped, []);
});

test('normalizeConfigObject — leaves a clean config alone (no dropped)', () => {
    const raw = {
        theme: { theme: 'neon' }, display: { monitor: 'DP-3' }, launcherOrder: ['steam'],
        customLaunchers: [], feedback: { sound: true }, mainController: { mac: 'x' },
        tvMode: {}, usage: {}, recentGames: {}, language: 'hu', setupDone: false,
    };
    const { config: out, dropped } = normalizeConfigObject(raw);
    assert.deepEqual(dropped, []);
    assert.deepEqual(out, raw);
});

test('KEY_TYPES — alwaysOnTop is normalized; a retired marker (_launcherModelV2, disabledBuiltins) is an unknown key, kept', () => {
    const { config: out, dropped } = normalizeConfigObject({
        alwaysOnTop: 'igen', disabledBuiltins: 'steam', _launcherModelV2: 1,
    });
    assert.deepEqual(dropped, ['alwaysOnTop']);
    assert.deepEqual(out, { disabledBuiltins: 'steam', _launcherModelV2: 1 });
});
