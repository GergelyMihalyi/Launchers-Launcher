'use strict';

// lib/launchers/duckstation-disc.js — the serial of a PS1 disc image: a REAL ISO9660 traversal (PVD -> root-directory extent ->
// SYSTEM.CNF entry -> content) for TWO possible geometries: plain 2048 bytes/sector (`.iso`) AND raw 2352 bytes/sector, Mode2/Form1
// (`.bin`, most of the user's collection — per the `.cue` `TRACK 01 MODE2/2352` line; `buildFakeIso` `rawSectors` follows the
// geometry measured on the machine: PVD in logical sector 16, data offset 24 bytes inside the raw sector); a `.pbp` package's
// PARAM.SFO `DISC_ID`. (The other geometries: test/launchers/shared/disc-image-reader.test.js; the `.cue`: shared/cue-sheet.test.js.)

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers/fs.js');
const { buildFakeIso, serialToBootLine, buildFakeParamSfo, buildFakePbp } = require('../helpers/fixtures.js');
const { extractSerialFromDisc, extractPbpSerial } = require('../../lib/launchers/duckstation-disc.js');
const { resolveCueDataFile } = require('../../lib/launchers/shared/cue-sheet.js');

// A PS1 disc image (a SYSTEM.CNF in the root only), a plain 2048 bytes/sector `.iso` OR a raw 2352 bytes/sector `.bin`.
function buildPs1Disc({ cnfText, noMagic = false, noSystemCnf = false } = {}, rawSectors = false) {
    return buildFakeIso(noSystemCnf ? {} : { 'SYSTEM.CNF': cnfText }, { noMagic, rawSectors });
}
const buildFakePlainIso = (opts) => buildPs1Disc(opts, false);
const buildFakeRawBin = (opts) => buildPs1Disc(opts, true);

test('extractSerialFromDisc — plain 2048 bytes/sector .iso (the PCSX2 format)', () => {
    const dir = tmpDir('gl-ds-disc-');
    const p = path.join(dir, 'game.iso');
    fs.writeFileSync(p, buildFakePlainIso({ cnfText: serialToBootLine('SCES-01420') }));
    assert.equal(extractSerialFromDisc(p), 'SCES-01420');
});

test('extractSerialFromDisc — raw 2352 bytes/sector .bin, Mode2/Form1 (the format of the user\'s collection)', () => {
    const dir = tmpDir('gl-ds-disc-');
    const p = path.join(dir, 'game.bin');
    fs.writeFileSync(p, buildFakeRawBin({ cnfText: serialToBootLine('SLUS-00821') }));
    assert.equal(extractSerialFromDisc(p), 'SLUS-00821');
});

// Case found in production (the user's "Tekken 3" disc): the boot file is in a subdirectory
// (`BOOT = cdrom:\TEKKEN3\SLUS_004.02;1`) — the naive "directly in the root" assumption would
// have turned this into null.
test('extractSerialFromDisc — the boot file is in a subdirectory (BOOT = cdrom:\\<folder>\\<exe>;1)', () => {
    const dir = tmpDir('gl-ds-disc-');
    const p = path.join(dir, 'game.bin');
    fs.writeFileSync(p, buildFakeRawBin({ cnfText: serialToBootLine('SLUS-00402', { subdir: 'TEKKEN3' }) }));
    assert.equal(extractSerialFromDisc(p), 'SLUS-00402');
});

test('extractSerialFromDisc — no CD001 magic in any geometry -> null', () => {
    const dir = tmpDir('gl-ds-disc-');
    const p = path.join(dir, 'game.bin');
    fs.writeFileSync(p, buildFakeRawBin({ cnfText: serialToBootLine('SLUS-00821'), noMagic: true }));
    assert.equal(extractSerialFromDisc(p), null);
});

test('extractSerialFromDisc — no SYSTEM.CNF entry in the root directory -> null', () => {
    const dir = tmpDir('gl-ds-disc-');
    const p = path.join(dir, 'game.bin');
    fs.writeFileSync(p, buildFakeRawBin({ noSystemCnf: true }));
    assert.equal(extractSerialFromDisc(p), null);
});

test('extractSerialFromDisc — SYSTEM.CNF is present, but no BOOT line -> null', () => {
    const dir = tmpDir('gl-ds-disc-');
    const p = path.join(dir, 'game.bin');
    fs.writeFileSync(p, buildFakeRawBin({ cnfText: 'TCB = 4\r\n' }));
    assert.equal(extractSerialFromDisc(p), null);
});

test('extractSerialFromDisc — not an ISO9660 image (e.g. a .pbp package — extractPbpSerial reads it) -> null, does not throw', () => {
    const dir = tmpDir('gl-ds-disc-');
    const p = path.join(dir, 'game.pbp');
    fs.writeFileSync(p, Buffer.from('\0PBP' + 'x'.repeat(5000)));
    assert.equal(extractSerialFromDisc(p), null);
});

test('extractSerialFromDisc — nonexistent file -> null, does not throw', () => {
    assert.equal(extractSerialFromDisc('/does/not/exist/game.bin'), null);
});

test('extractPbpSerial — the PARAM.SFO DISC_ID in the gamedb\'s form + the package TITLE', () => {
    const dir = tmpDir('gl-ds-pbp-');
    const write = (name, fields) => {
        const p = path.join(dir, name);
        fs.writeFileSync(p, buildFakePbp({ paramSfo: buildFakeParamSfo(fields) }));
        return p;
    };
    assert.deepEqual(extractPbpSerial(write('a.pbp', { DISC_ID: 'SLUS01017', TITLE: ' Alundra 2 - A New Legend Begins ' })),
        { serial: 'SLUS-01017', title: 'Alundra 2 - A New Legend Begins' });
    assert.deepEqual(extractPbpSerial(write('b.pbp', { DISC_ID: 'scus_944.23' })), { serial: 'SCUS-94423', title: null });
    assert.deepEqual(extractPbpSerial(write('c.pbp', { DISC_ID: 'HOMEBREW1', TITLE: 'Homebrew' })), { serial: null, title: 'Homebrew' });
    const bad = path.join(dir, 'd.pbp');
    fs.writeFileSync(bad, 'not a pbp');
    assert.deepEqual(extractPbpSerial(bad), { serial: null, title: null });
});

test('the library module re-exports the same readers', () => {
    const lib = require('../../lib/launchers/duckstation-library.js');
    assert.equal(lib.extractSerialFromDisc, extractSerialFromDisc);
    assert.equal(lib.resolveCueDataFile, resolveCueDataFile);
    assert.equal(lib.extractPbpSerial, extractPbpSerial);
});
