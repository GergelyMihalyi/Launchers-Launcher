// @ts-check
'use strict';

// The "what is still missing" checklist of the added emulators, built from facts gathered by the caller (pure): per emulator its game
// folder, flatpak access, BIOS / keys / firmware, starting config, RetroArch's cores. Each check is `{ id, state, params }` — the renderer
// words it (`emu.check.<id>.<state>`). Background: docs/dev/emu-setup.md#checklist

const { foldersForEmulator } = require('./emu-systems.js');
const { BIOS_TARGETS } = require('./bios-targets.js');

/** Display names of the BIOS systems (bios-catalog ids). */
const BIOS_SYSTEM_LABELS = {
    psx: 'PS1', ps2: 'PS2', gb: 'GB', gbc: 'GBC', gba: 'GBA', nds: 'NDS', fds: 'FDS', segacd: 'Sega CD', saturn: 'Saturn', pcengine: 'PC Engine',
};

/**
 * @typedef {{ id: string, state: 'ok' | 'warn' | 'todo' | 'info', params?: Record<string, string | number> }} EmuCheck
 * @typedef {{ id: string, name: string, checks: EmuCheck[] }} EmuStatusRow
 */

/**
 * @param {Object} f
 * @param {Array<{ id: string, name?: string }>} f.launchers the added launchers
 * @param {string} f.romRoot
 * @param {Record<string, number>} f.folderCounts entries per system folder (`folderEntryCounts`)
 * @param {Array<{ source: string, dir: string, visible: boolean }>} f.unseen the ROM-access items under the game folder the sandbox
 *   cannot see
 * @param {Record<string, { systems: Record<string, number>, keys: Record<string, boolean> }>} f.bios `biosStatus`
 * @param {Record<string, 'seeded' | 'own' | 'pending'>} f.seeds `seedStates`
 * @param {Array<{ folder: string, files: number, core: boolean }>} f.retroSystems RetroArch's systems in the game folder
 * @param {boolean | null} f.ryujinxFirmware is a firmware installed (null: not known)
 * @returns {EmuStatusRow[]}
 */
function buildEmuSetupStatus(f) {
    const rows = [];
    for (const l of f.launchers) {
        const checks = /** @type {EmuCheck[]} */ ([]);
        const folders = foldersForEmulator(l.id);
        if (folders.length) {
            const files = folders.reduce((n, d) => n + (f.folderCounts[d] || 0), 0);
            if (!f.romRoot) checks.push({ id: 'folder', state: 'todo' });
            else checks.push({ id: 'folder', state: files ? 'ok' : 'info', params: { folders: folders.join(', '), files } });
        }
        const hidden = f.unseen.filter((u) => u.source === l.id).length;
        if (hidden) checks.push({ id: 'access', state: 'warn', params: { count: hidden } });
        if (l.id === 'retroarch') checks.push(...retroarchChecks(f));
        const target = BIOS_TARGETS.find((t) => t.id === l.id);
        const bios = f.bios[l.id];
        if (target && target.systems && !target.systems.includes('*') && bios) {
            const sys = target.systems[0];
            const n = bios.systems[sys] || 0;
            checks.push({ id: 'bios', state: n ? 'ok' : 'todo', params: { system: BIOS_SYSTEM_LABELS[sys] || sys, count: n } });
        }
        if (target && target.keys && bios) {
            const missing = target.keys.filter((k) => !bios.keys[k]);
            // Cemu's keys.txt only matters for encrypted dumps — information, not a to-do
            const state = missing.length ? (l.id === 'cemu' ? 'info' : 'todo') : 'ok';
            checks.push({ id: 'keys', state, params: { files: (missing.length ? missing : target.keys).join(', ') } });
        }
        if (l.id === 'ryujinx' && f.ryujinxFirmware !== null) checks.push({ id: 'firmware', state: f.ryujinxFirmware ? 'ok' : 'todo' });
        if (f.seeds[l.id]) checks.push({ id: 'seed', state: f.seeds[l.id] === 'pending' ? 'info' : 'ok', params: { by: f.seeds[l.id] } });
        if (checks.length) rows.push({ id: l.id, name: l.name || l.id, checks });
    }
    return rows;
}

/** RetroArch: the BIOS systems it has + per game-folder system whether a core is installed. @param {any} f @returns {EmuCheck[]} */
function retroarchChecks(f) {
    const out = /** @type {EmuCheck[]} */ ([]);
    const bios = f.bios.retroarch;
    if (bios) {
        const have = Object.keys(bios.systems).map((s) => BIOS_SYSTEM_LABELS[s] || s);
        out.push({ id: 'retroBios', state: have.length ? 'ok' : 'info', params: { systems: have.join(', ') } });
    }
    const withFiles = f.retroSystems.filter((s) => s.files > 0);
    const noCore = withFiles.filter((s) => !s.core).map((s) => s.folder);
    if (withFiles.length) {
        out.push(noCore.length
            ? { id: 'cores', state: 'todo', params: { folders: noCore.join(', ') } }
            : { id: 'cores', state: 'ok', params: { count: withFiles.length } });
    }
    return out;
}

module.exports = { buildEmuSetupStatus, BIOS_SYSTEM_LABELS };
