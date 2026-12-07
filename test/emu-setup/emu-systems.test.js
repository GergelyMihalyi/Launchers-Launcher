'use strict';

// lib/emu-setup/emu-systems.js — the game folder's system table and its lookups.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
    EMU_SYSTEMS, BIOS_FOLDER, foldersForEmulator, retroarchSystems, ROOT_EMULATOR_IDS,
} = require('../../lib/emu-setup/emu-systems.js');
const { EMULATOR_REGISTRY } = require('../../shared/launcher-registry.js');

test('EMU_SYSTEMS — unique ES-DE folder names, none is the BIOS folder', () => {
    const folders = EMU_SYSTEMS.map((s) => s.folder);
    assert.equal(new Set(folders).size, folders.length);
    assert.ok(!folders.includes(BIOS_FOLDER));
    for (const f of folders) assert.match(f, /^[a-z0-9]+$/, `${f}: an ES-DE folder name is lowercase`);
});

test('EMU_SYSTEMS — every standalone emulator is a registry emulator', () => {
    const ids = new Set(EMULATOR_REGISTRY.map((e) => e.id));
    for (const id of ROOT_EMULATOR_IDS) assert.ok(ids.has(id), `${id} is not in EMULATOR_REGISTRY`);
});

test('foldersForEmulator — Dolphin reads gc + wii, an unknown id nothing', () => {
    assert.deepEqual(foldersForEmulator('dolphin'), ['gc', 'wii']);
    assert.deepEqual(foldersForEmulator('duckstation'), ['psx']);
    assert.deepEqual(foldersForEmulator('steam'), []);
});

test('retroarchSystems — a system with an added standalone emulator is left to it', () => {
    const all = retroarchSystems([]).map((s) => s.folder);
    assert.ok(all.includes('psx') && all.includes('snes') && all.includes('nds'));
    assert.ok(!all.includes('ps2'), 'no libretro name → never RetroArch');
    const withDuck = retroarchSystems(['duckstation', 'melonds']).map((s) => s.folder);
    assert.ok(!withDuck.includes('psx') && !withDuck.includes('nds'));
    assert.ok(withDuck.includes('snes'));
});

test('the libretro names are RetroArch database names (no path separator)', () => {
    for (const s of EMU_SYSTEMS.filter((x) => x.libretro)) assert.equal(path.basename(String(s.libretro)), s.libretro);
});
