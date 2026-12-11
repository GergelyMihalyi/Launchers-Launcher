'use strict';

// lib/emu-setup/emu-seeds.js — the starting config is written ONLY where the emulator has no config yet (user decision 2026-12-06), with
// the BIOS copied first and the newest PS2 BIOS named; the bookkeeping (`emuSeeds`) and the checklist states.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir, mkdirp, writeFile } = require('../helpers/fs.js');
const { buildFakePs2Bios } = require('../helpers/fixtures.js');
const { createEmuSeeder, newestPs2Bios } = require('../../lib/emu-setup/emu-seeds.js');
const { scanBiosFolder } = require('../../lib/emu-setup/bios-folder-scan.js');

// the scan child's BIOS walk, in-process here
const scanFolder = async (dir) => scanBiosFolder(dir);
const { iniValue } = require('../../lib/emu-config/ini-text.js');

function fakeConfig(initial = {}) {
    const data = { ...initial };
    return { data, get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; } };
}

function setup(extra = {}) {
    const base = tmpDir();
    const romRoot = mkdirp(path.join(base, 'ROMs'));
    mkdirp(path.join(romRoot, 'ps2'));
    mkdirp(path.join(romRoot, 'psx'));
    const r = (n) => path.join(base, n);
    const roots = { duckstation: () => r('duck'), pcsx2: () => r('pcsx2'), retroarch: () => r('ra'), ryujinx: () => r('ryu'), cemuData: () => r('cemu') };
    const config = fakeConfig({ romRoot, ...extra });
    const lines = [];
    const seeder = createEmuSeeder({
        config, roots, getAddedIds: () => ['pcsx2', 'duckstation'], log: (m) => lines.push(m), scanUserBios: scanFolder, scanOwnBios: scanFolder,
    });
    return { base, romRoot, roots, r, config, seeder, lines };
}

test('seedIfMissing — PCSX2 without a config: the BIOS copied first and named, the game folder listed, the seed booked', async () => {
    const { romRoot, r, config, seeder } = setup();
    writeFile(romRoot, 'bios/old.bin', buildFakePs2Bios('0160EC20011004'));
    writeFile(romRoot, 'bios/new.bin', buildFakePs2Bios('0230EC20080220'));
    assert.equal(seeder.needsSeed('pcsx2'), true);
    const res = await seeder.seedIfMissing('pcsx2');
    assert.equal(res.seeded, true);
    const text = fs.readFileSync(r('pcsx2/inis/PCSX2.ini'), 'utf8');
    assert.equal(iniValue(text, 'Filenames', 'BIOS'), 'new.bin', 'the newest by ROMVER');
    assert.equal(iniValue(text, 'GameList', 'RecursivePaths'), path.join(romRoot, 'ps2'));
    assert.ok(fs.existsSync(r('pcsx2/bios/old.bin')));
    assert.equal(config.data.emuSeeds.pcsx2.file, r('pcsx2/inis/PCSX2.ini'));
    assert.equal(seeder.needsSeed('pcsx2'), false);
    assert.deepEqual(seeder.seedStates(), { duckstation: 'pending', pcsx2: 'seeded' });
});

test('seedIfMissing — an existing config of the user is never touched', async () => {
    const { r, seeder, config } = setup();
    writeFile(r('duck'), 'settings.ini', '[Main]\nmine = 1\n');
    assert.equal(seeder.needsSeed('duckstation'), false);
    assert.deepEqual(await seeder.seedIfMissing('duckstation'), { seeded: false });
    assert.equal(fs.readFileSync(r('duck/settings.ini'), 'utf8'), '[Main]\nmine = 1\n');
    assert.equal(config.data.emuSeeds, undefined);
    assert.equal(seeder.seedStates().duckstation, 'own');
});

test('seedIfMissing — an emulator without a seed, and no game folder: still a working config without folders', async () => {
    const { seeder, r, config } = setup();
    assert.deepEqual(await seeder.seedIfMissing('ryujinx'), { seeded: false });
    config.data.romRoot = '';
    assert.equal((await seeder.seedIfMissing('duckstation')).seeded, true);
    assert.equal(iniValue(fs.readFileSync(r('duck/settings.ini'), 'utf8'), 'GameList', 'RecursivePaths'), null);
});

test('newestPs2Bios — only top-level PS2 images count; none → null', async () => {
    const dir = tmpDir();
    assert.equal(await newestPs2Bios(dir, scanFolder), null);
    writeFile(dir, 'a.bin', buildFakePs2Bios('0170EC20030227'));
    writeFile(dir, 'sub/b.bin', buildFakePs2Bios('0250EC20100415'));
    assert.equal(await newestPs2Bios(dir, scanFolder), 'a.bin');
});
