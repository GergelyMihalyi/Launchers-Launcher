// @ts-check
'use strict';

// Where each emulator expects its BIOS / firmware / key files — one table row per emulator: the folder (read from the emulator's own
// config when it has one, else its default), which systems / key files it takes and under which name. Background:
// docs/dev/emu-setup.md#bios-and-keys

const fs = require('fs');
const os = require('os');
const path = require('path');
const { iniValue, cfgValue } = require('../emu-config/ini-text.js');
const { resolveConfigDir } = require('../emu-config/config-dir.js');

/** @param {string} file */
function readText(file) {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch (err) {
        return '';
    }
}

/** DuckStation: `[BIOS] SearchDirectory` of `settings.ini`, default `<root>/bios`. @param {string} root */
function duckstationBiosDir(root) {
    return resolveConfigDir(iniValue(readText(path.join(root, 'settings.ini')), 'BIOS', 'SearchDirectory'), root, path.join(root, 'bios'));
}

/** PCSX2: `[Folders] Bios` of `inis/PCSX2.ini`, default `<root>/bios`. @param {string} root */
function pcsx2BiosDir(root) {
    return resolveConfigDir(iniValue(readText(path.join(root, 'inis', 'PCSX2.ini')), 'Folders', 'Bios'), root, path.join(root, 'bios'));
}

/**
 * RetroArch: `system_directory` of `retroarch.cfg` (`~` = home, `:` = the config folder, `default` = `<root>/system`).
 * @param {string} root @param {string} [home]
 */
function retroarchSystemDir(root, home = os.homedir()) {
    return resolveConfigDir(cfgValue(readText(path.join(root, 'retroarch.cfg')), 'system_directory'), root, path.join(root, 'system'), home);
}

/**
 * @typedef {Object} BiosTarget
 * @property {string} id the emulator (launcher id)
 * @property {(roots: Record<string, () => string>) => string} dir its BIOS / key folder (`roots`: the libraries' variant-aware roots)
 * @property {string[]} [systems] the BIOS systems it takes (bios-catalog ids; `'*'` = every one)
 * @property {string[]} [keys] the key files it takes (lowercase names)
 * @property {'first' | 'base' | 'all'} [naming] `first`: the catalog's first name · `base`: its file name without a sub-folder (PCSX2) ·
 *   `all`: every name with its sub-folder (RetroArch's cores each look for their own name, e.g. `scph5502.bin` AND `scph5552.bin`)
 */

/** @type {BiosTarget[]} */
const BIOS_TARGETS = [
    { id: 'duckstation', systems: ['psx'], naming: 'first', dir: (r) => duckstationBiosDir(r.duckstation()) },
    { id: 'pcsx2', systems: ['ps2'], naming: 'base', dir: (r) => pcsx2BiosDir(r.pcsx2()) },
    { id: 'retroarch', systems: ['*'], naming: 'all', dir: (r) => retroarchSystemDir(r.retroarch()) },
    { id: 'ryujinx', keys: ['prod.keys', 'title.keys'], dir: (r) => path.join(r.ryujinx(), 'system') },
    { id: 'cemu', keys: ['keys.txt'], dir: (r) => r.cemuData() },
];

/**
 * The file names a recognized file gets in a target (relative to the target folder).
 * @param {BiosTarget} target @param {{ kind: string, system: string, names: string[] }} match
 * @returns {string[]}
 */
function targetNames(target, match) {
    if (match.kind === 'key') return (target.keys || []).includes(match.names[0]) ? [match.names[0]] : [];
    const systems = target.systems || [];
    if (!systems.includes('*') && !systems.includes(match.system)) return [];
    if (target.naming === 'all') {
        // a PS2 BIOS known only by its ROMVER keeps its own name, in the PS2 core's folder
        return match.names.map((n) => (match.system === 'ps2' && !n.includes('/') ? `pcsx2/bios/${n}` : n));
    }
    if (target.naming === 'base') return [path.basename(match.names[0])];
    return [match.names[0]];
}

module.exports = { BIOS_TARGETS, targetNames, duckstationBiosDir, pcsx2BiosDir, retroarchSystemDir };
