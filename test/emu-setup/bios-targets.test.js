'use strict';

// lib/emu-setup/bios-targets.js — each emulator's BIOS / key folder (from its own config, else the default) and the target names.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const {
    BIOS_TARGETS, targetNames, duckstationBiosDir, pcsx2BiosDir, retroarchSystemDir,
} = require('../../lib/emu-setup/bios-targets.js');

const target = (id) => BIOS_TARGETS.find((t) => t.id === id);

test('duckstationBiosDir — [BIOS] SearchDirectory: missing → <root>/bios, relative → from the root, absolute as it is', () => {
    const root = tmpDir();
    assert.equal(duckstationBiosDir(root), path.join(root, 'bios'));
    writeFile(root, 'settings.ini', '[Main]\nSettingsVersion = 3\n\n[BIOS]\nSearchDirectory = ../../doc/abc/bios\n');
    assert.equal(duckstationBiosDir(root), path.resolve(root, '../../doc/abc/bios'));
    writeFile(root, 'settings.ini', '[BIOS]\nSearchDirectory = /data/bios\n');
    assert.equal(duckstationBiosDir(root), '/data/bios');
});

test('pcsx2BiosDir — [Folders] Bios of inis/PCSX2.ini', () => {
    const root = tmpDir();
    assert.equal(pcsx2BiosDir(root), path.join(root, 'bios'));
    writeFile(root, 'inis/PCSX2.ini', '[Folders]\nBios = /mnt/ps2/bios\n');
    assert.equal(pcsx2BiosDir(root), '/mnt/ps2/bios');
});

test('retroarchSystemDir — default / `~` / `:` / absolute', () => {
    const root = tmpDir();
    assert.equal(retroarchSystemDir(root, '/home/u'), path.join(root, 'system'));
    writeFile(root, 'retroarch.cfg', 'system_directory = "default"\n');
    assert.equal(retroarchSystemDir(root, '/home/u'), path.join(root, 'system'));
    writeFile(root, 'retroarch.cfg', 'system_directory = "~/RetroArch/system"\n');
    assert.equal(retroarchSystemDir(root, '/home/u'), '/home/u/RetroArch/system');
    writeFile(root, 'retroarch.cfg', 'system_directory = ":/sys"\n');
    assert.equal(retroarchSystemDir(root, '/home/u'), path.join(root, 'sys'));
    writeFile(root, 'retroarch.cfg', 'system_directory = "/data/system"\n');
    assert.equal(retroarchSystemDir(root, '/home/u'), '/data/system');
});

test('targetNames — first name / base name / every name; a key only where it belongs', () => {
    const psx = { kind: 'bios', system: 'psx', names: ['scph5501.bin', 'scph7003.bin'] };
    const ps2 = { kind: 'bios', system: 'ps2', names: ['pcsx2/bios/scph39001.bin'] };
    const ps2Own = { kind: 'bios', system: 'ps2', names: ['my-dump.bin'] };
    const prod = { kind: 'key', system: 'switch', names: ['prod.keys'] };
    assert.deepEqual(targetNames(target('duckstation'), psx), ['scph5501.bin']);
    assert.deepEqual(targetNames(target('duckstation'), ps2), []);
    assert.deepEqual(targetNames(target('pcsx2'), ps2), ['scph39001.bin']);
    assert.deepEqual(targetNames(target('retroarch'), psx), ['scph5501.bin', 'scph7003.bin']);
    assert.deepEqual(targetNames(target('retroarch'), ps2Own), ['pcsx2/bios/my-dump.bin']);
    assert.deepEqual(targetNames(target('ryujinx'), prod), ['prod.keys']);
    assert.deepEqual(targetNames(target('cemu'), prod), []);
    assert.deepEqual(targetNames(target('ryujinx'), psx), []);
});

test('BIOS_TARGETS — the folders come from the roots', () => {
    const roots = { duckstation: () => '/d', pcsx2: () => '/p', retroarch: () => '/r', ryujinx: () => '/y', cemuData: () => '/c' };
    assert.equal(target('ryujinx').dir(roots), '/y/system');
    assert.equal(target('cemu').dir(roots), '/c');
    assert.equal(target('pcsx2').dir(roots), '/p/bios');
});
