'use strict';

// lib/frame-gen/emulator-vulkan.js — the renderer state per emulator and setting it to Vulkan in the emulator's own config file.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { withTempHome, writeFile } = require('../helpers/fs.js');
const { VULKAN_TARGETS, BACKUP_SUFFIX, rendererState, setVulkan } = require('../../lib/frame-gen/emulator-vulkan.js');
const { EMULATOR_REGISTRY } = require('../../shared/launcher-registry.js');

const read = (files) => ({ readFile: (p) => { const k = Object.keys(files).find((f) => p.endsWith(f)); if (!k) throw new Error('ENOENT'); return files[k]; } });

test('every frame-gen emulator (registry except the idLaunch ones) + RetroArch has a row', () => {
    for (const id of [...EMULATOR_REGISTRY.filter((e) => !e.idLaunch).map((e) => e.id), 'retroarch']) {
        assert.ok(VULKAN_TARGETS[id], `${id} is missing from VULKAN_TARGETS`);
    }
});

test('rendererState — vulkan / auto / other / missing / unsupported / unknown', () => {
    assert.deepEqual(rendererState('duckstation', read({ 'settings.ini': '[GPU]\nRenderer = Automatic\n' })),
        { supported: true, state: 'auto', label: 'Automatic', ok: true }); // DuckStation's automatic is Vulkan on Linux
    assert.deepEqual(rendererState('pcsx2', read({ 'PCSX2.ini': '[EmuCore/GS]\nRenderer = -1\n' })),
        { supported: true, state: 'auto', label: 'Automatic', ok: false });
    assert.equal(rendererState('pcsx2', read({ 'PCSX2.ini': '[EmuCore/GS]\nRenderer = 14\n' })).ok, true);
    assert.deepEqual(rendererState('dolphin', read({ 'Dolphin.ini': '[Core]\nCPUCore = 1\n' })),
        { supported: true, state: 'other', label: 'OpenGL', ok: false });
    assert.equal(rendererState('ppsspp', read({ 'ppsspp.ini': '[Graphics]\nGraphicsBackend = 0 (OPENGL)\n' })).label, 'OpenGL');
    assert.equal(rendererState('cemu', read({ 'settings.xml': '<c><Graphic><api>1</api></Graphic></c>' })).ok, true);
    assert.equal(rendererState('ryujinx', read({ 'Config.json': '{"graphics_backend":"Vulkan"}' })).ok, true);
    assert.equal(rendererState('retroarch', read({ 'retroarch.cfg': 'video_driver = "gl"\n' })).label, 'OpenGL');
    assert.deepEqual(rendererState('retroarch', read({})), { supported: true, state: 'missing', label: '', ok: false });
    assert.deepEqual(rendererState('melonds'), { supported: false });
    assert.equal(rendererState('my-custom-emu'), null);
});

test('setVulkan — writes the value, keeps a backup; refuses while running / without a config / for melonDS', async () => {
    await withTempHome(async (home) => {
        const file = VULKAN_TARGETS.retroarch.file();
        assert.ok(file.startsWith(home));
        writeFile(path.dirname(file), path.basename(file), 'menu_driver = "ozone"\nvideo_driver = "gl"\n');
        const log = () => {};
        assert.deepEqual(await setVulkan('retroarch', { isRunning: async () => true, log }), { ok: false, error: 'running' });
        assert.deepEqual(await setVulkan('retroarch', { isRunning: async () => false, log }), { ok: true });
        assert.equal(fs.readFileSync(file, 'utf8'), 'menu_driver = "ozone"\nvideo_driver = "vulkan"\n');
        assert.equal(fs.readFileSync(file + BACKUP_SUFFIX, 'utf8'), 'menu_driver = "ozone"\nvideo_driver = "gl"\n');
        assert.equal(rendererState('retroarch').ok, true);
        assert.deepEqual(await setVulkan('dolphin', { isRunning: async () => false, log }), { ok: false, error: 'missing' });
        assert.deepEqual(await setVulkan('melonds', { isRunning: async () => false, log }), { ok: false, error: 'unsupported' });
    });
});
