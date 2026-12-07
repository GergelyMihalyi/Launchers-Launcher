// @ts-check
'use strict';

// Whether an emulator renders with Vulkan — lsfg-vk is a Vulkan layer, an OpenGL emulator gets nothing — and setting it to Vulkan in
// the emulator's OWN config file (the wizard's emulator step, confirmed by the user). One table row per emulator (`VULKAN_TARGETS`):
// the file (the library's config root, so the native/flatpak variant is followed), the key, the Vulkan value, and how to read the
// current one. Writing: only while the emulator is not running (it would overwrite the file on exit), after a one-file backup
// (`<file>.launchers-launcher.bak`). Background: docs/dev/frame-gen.md#the-setup-wizard

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../fs-atomic.js');
const { readConfigValue, writeConfigValue } = require('../emu-config/emulator-config-edit.js');
const { duckstationConfigRoot } = require('../launchers/duckstation-library.js');
const { pcsx2ConfigRoot } = require('../launchers/pcsx2-library.js');
const { dolphinConfigRoot } = require('../launchers/dolphin-library.js');
const { ppssppConfigRoot } = require('../launchers/ppsspp-library.js');
const { cemuConfigRoot } = require('../launchers/cemu-library.js');
const { ryujinxConfigRoot } = require('../launchers/ryujinx-library.js');
const { retroarchConfigRoot } = require('../launchers/retroarch-library.js');

const BACKUP_SUFFIX = '.launchers-launcher.bak';

/**
 * @typedef {Object} VulkanTarget
 * @property {() => string} file the config file (live: follows the launcher variant)
 * @property {import('../emu-config/emulator-config-edit.js').ConfigWhere} where
 * @property {string} vulkan the value that selects Vulkan
 * @property {(v: string|null) => 'vulkan'|'auto'|'other'} classify `null` = the key is missing (the emulator's default)
 * @property {(v: string|null) => string} label the current value for display
 * @property {boolean} [autoIsVulkan] the "automatic" choice is Vulkan on Linux (verified on the machine) — nothing to set
 */

const named = (map, fallback) => (v) => (v == null ? fallback : (map[v] || v));

/** @type {Record<string, VulkanTarget|{ unsupported: true }>} */
const VULKAN_TARGETS = {
    duckstation: {
        file: () => path.join(duckstationConfigRoot(), 'settings.ini'),
        where: { format: 'ini', section: 'GPU', key: 'Renderer' }, vulkan: 'Vulkan',
        classify: (v) => (v == null || /^automatic$/i.test(v) ? 'auto' : (/^vulkan$/i.test(v) ? 'vulkan' : 'other')),
        label: named({}, 'Automatic'),
        autoIsVulkan: true, // Tekken 3 with Renderer = Automatic got the layer (2026-12-03)
    },
    pcsx2: {
        file: () => path.join(pcsx2ConfigRoot(), 'inis', 'PCSX2.ini'),
        where: { format: 'ini', section: 'EmuCore/GS', key: 'Renderer' }, vulkan: '14',
        classify: (v) => (v === '14' ? 'vulkan' : (v == null || v === '-1' ? 'auto' : 'other')),
        label: named({ '-1': 'Automatic', 12: 'OpenGL', 13: 'Software', 14: 'Vulkan', 11: 'Null' }, 'Automatic'),
    },
    dolphin: {
        file: () => path.join(dolphinConfigRoot(), 'Dolphin.ini'),
        where: { format: 'ini', section: 'Core', key: 'GFXBackend' }, vulkan: 'Vulkan',
        classify: (v) => (v === 'Vulkan' ? 'vulkan' : 'other'), // missing = OpenGL, Dolphin's Linux default
        label: named({ OGL: 'OpenGL' }, 'OpenGL'),
    },
    ppsspp: {
        file: () => path.join(ppssppConfigRoot(), 'PSP', 'SYSTEM', 'ppsspp.ini'),
        where: { format: 'ini', section: 'Graphics', key: 'GraphicsBackend' }, vulkan: '3 (VULKAN)',
        classify: (v) => (v == null ? 'auto' : (/^3\b/.test(v) ? 'vulkan' : 'other')),
        label: named({ '0 (OPENGL)': 'OpenGL', '3 (VULKAN)': 'Vulkan' }, 'Automatic'),
    },
    cemu: {
        file: () => path.join(cemuConfigRoot(), 'settings.xml'),
        where: { format: 'xml', block: 'Graphic', tag: 'api' }, vulkan: '1',
        classify: (v) => (v === '1' ? 'vulkan' : 'other'),
        label: named({ 0: 'OpenGL', 1: 'Vulkan' }, 'OpenGL'),
    },
    ryujinx: {
        file: () => path.join(ryujinxConfigRoot(), 'Config.json'),
        where: { format: 'json', key: 'graphics_backend' }, vulkan: 'Vulkan',
        classify: (v) => (v === 'Vulkan' ? 'vulkan' : (v == null || v === 'Auto' ? 'auto' : 'other')),
        label: named({ OpenGl: 'OpenGL' }, 'Automatic'),
    },
    retroarch: {
        file: () => path.join(retroarchConfigRoot(), 'retroarch.cfg'),
        where: { format: 'cfg', key: 'video_driver' }, vulkan: 'vulkan',
        classify: (v) => (v === 'vulkan' ? 'vulkan' : (v == null || v === '' ? 'auto' : 'other')),
        label: named({ gl: 'OpenGL', glcore: 'OpenGL core', vulkan: 'Vulkan', sdl2: 'SDL2' }, 'Automatic'),
    },
    melonds: { unsupported: true }, // OpenGL / software only — lsfg-vk cannot hook it
};

/**
 * The renderer state of a launcher: `null` = not known (a custom ROM-source launcher), `{ supported: false }` = no Vulkan at all,
 * else `{ supported, state: 'vulkan'|'auto'|'other'|'missing', label, ok }` (`missing` = no config file yet: start the emulator once).
 * @param {string} launcherId
 * @param {{ readFile?: (p: string) => string }} [io]
 */
function rendererState(launcherId, io = {}) {
    const t = VULKAN_TARGETS[launcherId];
    if (!t) return null;
    if ('unsupported' in t) return { supported: false };
    const readFile = io.readFile || ((p) => fs.readFileSync(p, 'utf8'));
    const file = t.file();
    let text;
    try { text = readFile(file); } catch { return { supported: true, state: 'missing', label: '', ok: false }; }
    const value = readConfigValue(text, t.where);
    const state = t.classify(value);
    return { supported: true, state, label: t.label(value), ok: state === 'vulkan' || (state === 'auto' && !!t.autoIsVulkan) };
}

/**
 * Sets the emulator's renderer to Vulkan. `{ ok }` or `{ ok: false, error: 'unsupported'|'missing'|'running'|'edit' }`.
 * @param {string} launcherId
 * @param {{ isRunning: () => Promise<boolean>, log: (msg: string) => void }} deps
 */
async function setVulkan(launcherId, { isRunning, log }) {
    const t = VULKAN_TARGETS[launcherId];
    if (!t || 'unsupported' in t) return { ok: false, error: 'unsupported' };
    if (await isRunning()) return { ok: false, error: 'running' };
    const file = t.file();
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return { ok: false, error: 'missing' }; }
    let next;
    try { next = writeConfigValue(text, t.where, t.vulkan); } catch (err) {
        log(`[frame-gen] ${launcherId}: cannot edit ${file}: ${err.message}`);
        return { ok: false, error: 'edit' };
    }
    if (next === text) return { ok: true };
    fs.copyFileSync(file, file + BACKUP_SUFFIX);
    writeFileAtomic(file, next);
    log(`[frame-gen] ${launcherId}: renderer set to Vulkan in ${file} (backup: ${path.basename(file)}${BACKUP_SUFFIX})`);
    return { ok: true };
}

module.exports = { VULKAN_TARGETS, BACKUP_SUFFIX, rendererState, setVulkan };
