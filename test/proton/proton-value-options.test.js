'use strict';

// lib/proton/proton-value-options.js — the value rows' choices: GE-Proton's cached upscaler manifests (FSR4 versions) and the active
// monitors.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const {
    createProtonValueOptions, manifestPaths, fsr4VersionsOf, compareVersionsDesc,
} = require('../../lib/proton/proton-value-options.js');

const drv = (version, dev = false) => ({ version, is_dev_file: dev, file_description: 'FSR4 Driver DLL' });

test('manifestPaths — the host cache, then the Heroic and the Steam flatpak', () => {
    assert.deepEqual(manifestPaths('/h'), [
        '/h/.cache/protonfixes/upscalers/manifest.json',
        '/h/.var/app/com.heroicgameslauncher.hgl/cache/protonfixes/upscalers/manifest.json',
        '/h/.var/app/com.valvesoftware.Steam/cache/protonfixes/upscalers/manifest.json',
    ]);
});

test('fsr4VersionsOf — the driver DLL\'s versions, no dev builds, no junk', () => {
    assert.deepEqual(fsr4VersionsOf({ fsr_40_drv: [drv('4.0.0'), drv('4.1.1'), drv('4.2.0', true), drv('x'), null], dlss: [drv('3.1.0')] }),
        ['4.0.0', '4.1.1']);
    assert.deepEqual(fsr4VersionsOf({}), []);
    assert.deepEqual(fsr4VersionsOf(null), []);
});

test('compareVersionsDesc — numeric per part, newest first', () => {
    assert.deepEqual(['4.0.0', '4.10.0', '4.9.1', '4.1'].sort(compareVersionsDesc), ['4.10.0', '4.9.1', '4.1', '4.0.0']);
});

test('options — the versions of every cache (merged, newest first), the active monitors with their labels', async () => {
    const files = {
        [path.join('/h', '.cache/protonfixes/upscalers/manifest.json')]: JSON.stringify({ fsr_40_drv: [drv('4.0.0'), drv('4.1.1')] }),
        [path.join('/h', '.var/app/com.heroicgameslauncher.hgl/cache/protonfixes/upscalers/manifest.json')]:
            JSON.stringify({ fsr_40_drv: [drv('4.1.1'), drv('4.2.0')] }),
        [path.join('/h', '.var/app/com.valvesoftware.Steam/cache/protonfixes/upscalers/manifest.json')]: '{broken',
    };
    let reads = 0;
    const opts = createProtonValueOptions({
        homeDir: '/h',
        stat: async (p) => { if (!(p in files)) throw new Error('ENOENT'); return { mtimeMs: 1, size: files[p].length }; },
        readFile: async (p) => { reads++; return files[p]; },
        listMonitors: async () => [
            { name: 'DP-3', label: 'DP-3 — 2560×1080', active: true },
            { name: 'HDMI-A-1', label: '', active: true },
            { name: 'DP-1', label: 'DP-1 — 1920×1080', active: false },
            { name: 'bad name', label: 'x', active: true },
        ],
    });
    const res = await opts.options();
    assert.deepEqual(res.fsr4Version.map((o) => o.value), ['4.2.0', '4.1.1', '4.0.0']);
    assert.deepEqual(res.waylandMonitor, [{ value: 'DP-3', label: 'DP-3 — 2560×1080' }, { value: 'HDMI-A-1', label: 'HDMI-A-1' }]);
    const before = reads;
    await opts.fsr4Versions();
    assert.equal(reads, before + 1, 'an unchanged manifest is not parsed again (only the broken one is re-read)');
});

test('options — no cache, no monitor list: empty choices, never a throw', async () => {
    const opts = createProtonValueOptions({
        homeDir: '/h',
        stat: async () => { throw new Error('ENOENT'); },
        listMonitors: async () => { throw new Error('kscreen-doctor failed'); },
    });
    assert.deepEqual(await opts.options(), { waylandMonitor: [], fsr4Version: [] });
});
