'use strict';

// lib/mangohud/mangohud-layout.js — the settings tables, validation, the resolved layout and the MANGOHUD_CONFIG string.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    MANGOHUD_ELEMENTS, MANGOHUD_DEFAULTS, normalizeMangohudSettings, validMangohudPatch, resolveMangohudLayout, mangohudConfigString,
    mangohudOptions,
} = require('../../lib/mangohud/mangohud-layout.js');

const base = (over = {}) => normalizeMangohudSettings({ ...MANGOHUD_DEFAULTS, ...over });

test('normalize — invalid fields fall back one by one, elements filtered + table order, empty custom list → fps', () => {
    assert.deepEqual(normalizeMangohudSettings(null), { ...MANGOHUD_DEFAULTS, elements: [...MANGOHUD_DEFAULTS.elements] });
    const s = normalizeMangohudSettings({ enabled: 'yes', preset: 'x', position: 'top-right', size: 'huge', background: 'dark', elements: ['ram', 'nope', 'fps', 'fps'] });
    assert.deepEqual(s, { enabled: false, preset: 'compact', position: 'top-right', size: 'medium', background: 'dark', elements: ['fps', 'ram'] });
    assert.deepEqual(normalizeMangohudSettings({ elements: [] }).elements, ['fps']);
});

test('validMangohudPatch — whole-patch validation', () => {
    assert.ok(validMangohudPatch({ enabled: true }));
    assert.ok(validMangohudPatch({ preset: 'custom', elements: ['fps', 'gpuTemp'] }));
    for (const bad of [null, [], {}, { enabled: 1 }, { preset: 'x' }, { size: 'huge' }, { other: 1 }, { elements: ['fps', 'x'] }, { elements: 'fps' }]) {
        assert.equal(validMangohudPatch(bad), false, JSON.stringify(bad));
    }
});

test('resolve — presets, custom list, a child element only with its parent row', () => {
    assert.deepEqual(resolveMangohudLayout(base({ preset: 'fps' })).elements, ['fps']);
    const compact = resolveMangohudLayout(base({ preset: 'compact' }));
    assert.equal(compact.horizontal, true);
    assert.deepEqual(compact.elements, ['fps', 'cpu', 'cpuTemp', 'gpu', 'gpuTemp']);
    const custom = resolveMangohudLayout(base({ preset: 'custom', elements: ['fps', 'cpuTemp', 'gpu', 'gpuFan', 'time'] }));
    assert.deepEqual(custom.elements, ['fps', 'gpu', 'gpuFan', 'time']); // cpuTemp needs the CPU row
});

test('config string — look first, every element written out (defaults must be turned off), fps_only alone', () => {
    assert.equal(mangohudConfigString(base({ preset: 'fps', position: 'bottom-right', size: 'large', background: 'none' })),
        'position=bottom-right,font_size=48,background_alpha=0,fps_only');
    const s = mangohudConfigString(base({ preset: 'custom', elements: ['fps', 'vram'] })).split(',');
    assert.deepEqual(s.slice(0, 3), ['position=top-left', 'font_size=32', 'background_alpha=0.4']);
    assert.ok(s.includes('fps') && s.includes('vram') && s.includes('cpu_stats=0') && s.includes('gpu_stats=0') && s.includes('frame_timing=0'));
    assert.equal(s.length, 3 + MANGOHUD_ELEMENTS.length);
    assert.ok(mangohudConfigString(base({ preset: 'compact' })).includes(',horizontal,'));
    assert.ok(!mangohudConfigString(base()).includes('read_cfg')); // the user's own MangoHud.conf is never read
});

test('options — the lists the renderer steps through', () => {
    const o = mangohudOptions();
    assert.deepEqual(o.presets, ['fps', 'compact', 'detailed', 'custom']);
    assert.deepEqual(o.sizes, ['small', 'medium', 'large']);
    assert.ok(o.elements.find((e) => e.id === 'gpuTemp').requires === 'gpu');
});
