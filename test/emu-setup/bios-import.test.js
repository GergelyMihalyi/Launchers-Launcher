'use strict';

// lib/emu-setup/bios-import.js — the BIOS folder's recognized files copied into the added emulators' folders (never over an existing
// file), and the per-emulator status. Real files: a synthetic PS2 BIOS (recognized by its ROMVER) + key files (by name).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir, mkdirp, writeFile } = require('../helpers/fs.js');
const { buildFakePs2Bios } = require('../helpers/fixtures.js');
const { planBiosCopies, importBios, biosStatus } = require('../../lib/emu-setup/bios-import.js');
const { scanBiosFolder } = require('../../lib/emu-setup/bios-folder-scan.js');

// the scan child's walk, in-process here
const scanFolder = async (dir) => scanBiosFolder(dir);

function setup() {
    const base = tmpDir();
    const biosDir = mkdirp(path.join(base, 'ROMs', 'bios'));
    writeFile(biosDir, 'ps2/SCPH-39004.bin', buildFakePs2Bios('0160EC20011004'));
    writeFile(biosDir, 'prod.keys', 'key = value\n');
    writeFile(biosDir, 'keys.txt', 'abc\n');
    writeFile(biosDir, 'readme.txt', 'not a bios');
    writeFile(biosDir, '.hidden/prod.keys', 'hidden');
    const r = (n) => path.join(base, n);
    const roots = { duckstation: () => r('duck'), pcsx2: () => r('pcsx2'), retroarch: () => r('ra'), ryujinx: () => r('ryu'), cemuData: () => r('cemu') };
    return { base, biosDir, roots, r };
}

test('scanBiosFolder — recognized files only, sub-folders walked, hidden ones skipped', async () => {
    const { biosDir } = setup();
    const found = scanBiosFolder(biosDir);
    assert.deepEqual(found.map((f) => path.relative(biosDir, f.file)).sort(), ['keys.txt', 'prod.keys', 'ps2/SCPH-39004.bin']);
    assert.deepEqual(scanBiosFolder(path.join(biosDir, 'missing')), []);
});

test('importBios — into every added emulator that takes it, under its names; a second run copies nothing', async () => {
    const { biosDir, roots, r } = setup();
    const res = await importBios({ biosDir, addedIds: ['pcsx2', 'retroarch', 'ryujinx', 'cemu', 'duckstation'], roots, scanFolder });
    assert.equal(res.ok, true);
    assert.equal(res.found, 3);
    assert.deepEqual(res.copied.map((c) => path.relative(r(''), c.dest)).sort(), [
        'cemu/keys.txt', 'pcsx2/bios/SCPH-39004.bin', 'ra/system/pcsx2/bios/SCPH-39004.bin', 'ryu/system/prod.keys',
    ]);
    assert.equal(fs.readFileSync(r('ryu/system/prod.keys'), 'utf8'), 'key = value\n');
    const again = await importBios({ biosDir, addedIds: ['pcsx2', 'retroarch', 'ryujinx', 'cemu'], roots, scanFolder });
    assert.deepEqual(again.copied, []);
});

test('importBios — an existing file of the emulator is never overwritten', async () => {
    const { biosDir, roots, r } = setup();
    writeFile(r('ryu'), 'system/prod.keys', 'the user\'s own');
    await importBios({ biosDir, addedIds: ['ryujinx'], roots, scanFolder });
    assert.equal(fs.readFileSync(r('ryu/system/prod.keys'), 'utf8'), 'the user\'s own');
});

test('importBios — not added emulators get nothing', async () => {
    const { biosDir, roots, r } = setup();
    const res = await importBios({ biosDir, addedIds: ['steam'], roots, scanFolder });
    assert.deepEqual(res.copied, []);
    assert.equal(fs.existsSync(r('pcsx2')), false);
});

test('importBios — the emulators\' folders are looked at and made out of process; no answer → nothing copied', async (t) => {
    const { biosDir, roots, r } = setup();
    const seen = { exists: [], mkdirs: [] };
    const copy = async () => { throw new Error('must not copy'); };
    t.mock.method(fs, 'accessSync', () => { throw new Error('main touched a destination'); });
    const silent = await importBios({ biosDir, addedIds: ['ryujinx'], roots, scanFolder, copy,
        exists: async (paths) => { seen.exists.push(...paths); return null; }, mkdirs: async (dirs) => { seen.mkdirs.push(...dirs); return { ok: true }; } });
    assert.deepEqual(seen.exists.map((p) => path.relative(r('ryu'), p)).sort(), ['system/prod.keys']);
    assert.deepEqual(seen.mkdirs, []);
    assert.equal(silent.ok, false);
    assert.deepEqual(silent.copied, []);
    const copied = [];
    const res = await importBios({ biosDir, addedIds: ['ryujinx'], roots, scanFolder, copy: async (src, dest) => { copied.push(dest); },
        exists: async () => new Set(), mkdirs: async (dirs) => { seen.mkdirs.push(...dirs); return { ok: true }; } });
    assert.equal(res.ok, true);
    assert.deepEqual(seen.mkdirs, [path.join(r('ryu'), 'system')]);
    assert.deepEqual(copied, [path.join(r('ryu'), 'system', 'prod.keys')]);
});

test('planBiosCopies — a destination is planned once, the source itself and existing files are skipped', () => {
    const files = [{ file: '/b/a.bin', match: { kind: 'bios', system: 'ps2', names: ['a.bin'] } }];
    const targets = [{ target: { id: 'pcsx2', systems: ['ps2'], naming: 'base' }, dir: '/p/bios' }];
    assert.deepEqual(planBiosCopies(files, /** @type {any} */ (targets), () => false),
        [{ src: '/b/a.bin', dest: '/p/bios/a.bin', targetId: 'pcsx2', system: 'ps2' }]);
    assert.deepEqual(planBiosCopies(files, /** @type {any} */ (targets), () => true), []);
    assert.deepEqual(planBiosCopies(files, /** @type {any} */ ([{ ...targets[0], dir: '/b' }]), () => false), [], 'the source itself');
});

test('biosStatus — per emulator the BIOS systems it has and its key files', async () => {
    const { biosDir, roots } = setup();
    await importBios({ biosDir, addedIds: ['pcsx2', 'ryujinx'], roots, scanFolder });
    const st = await biosStatus({ addedIds: ['pcsx2', 'ryujinx', 'duckstation'], roots, scanFolder });
    assert.deepEqual(st.pcsx2.systems, { ps2: 1 });
    assert.deepEqual(st.ryujinx.keys, { 'prod.keys': true, 'title.keys': false });
    assert.deepEqual(st.duckstation.systems, {});
});
