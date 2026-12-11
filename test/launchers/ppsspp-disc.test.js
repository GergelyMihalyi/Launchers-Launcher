'use strict';

// lib/launchers/ppsspp-disc.js — a PSP game file's PARAM.SFO + ICON0.PNG: the two-level ISO9660 (`PSP_GAME/`) traversal (`buildPspIso`),
// a `.cso` through the shared reader (`buildFakeCso` compresses the ISO fixture; the CSO formats themselves:
// test/launchers/shared/cso-reader.test.js), and the disc id rule of a `.pbp`. The PARAM.SFO parser is in
// test/launchers/shared/param-sfo.test.js, the `.pbp` reader in test/launchers/shared/pbp-reader.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const { buildPspIso, buildFakeParamSfo, buildFakeCso } = require('../helpers/fixtures.js');
const { extractDiscMeta, ppssppDiscId } = require('../../lib/launchers/ppsspp-disc.js');

function writeTempFile(name, buf) {
    return writeFile(tmpDir('gl-ppsspp-file-'), name, buf);
}

test('extractDiscMeta — .iso: PSP_GAME/PARAM.SFO + PSP_GAME/ICON0.PNG with a two-level ISO9660 traversal', () => {
    const sfo = buildFakeParamSfo({ DISC_ID: 'ULES00789', TITLE: 'Dragon Ball Z Shin Budokai 2' });
    const icon = Buffer.from('fake-icon-bytes-iso');
    const isoPath = writeTempFile('game.iso', buildPspIso({ paramSfo: sfo, icon0: icon }));
    const meta = extractDiscMeta(isoPath);
    assert.equal(meta.sfo.DISC_ID, 'ULES00789');
    assert.ok(meta.icon.equals(icon));
});

test('extractDiscMeta — .iso: missing CD001 magic -> null', () => {
    const sfo = buildFakeParamSfo({ DISC_ID: 'X' });
    const isoPath = writeTempFile('bad.iso', buildPspIso({ paramSfo: sfo, noMagic: true }));
    assert.equal(extractDiscMeta(isoPath), null);
});

test('extractDiscMeta — .iso: missing PSP_GAME subdirectory -> null', () => {
    const sfo = buildFakeParamSfo({ DISC_ID: 'X' });
    const isoPath = writeTempFile('nogame.iso', buildPspIso({ paramSfo: sfo, noPspGame: true }));
    assert.equal(extractDiscMeta(isoPath), null);
});

test('extractDiscMeta — .cso: the CSO block decoding gives a byte-identical result to the plain .iso', () => {
    const sfo = buildFakeParamSfo({ DISC_ID: 'ULES00789', TITLE: 'Dragon Ball Z Shin Budokai 2' });
    const icon = Buffer.from('fake-icon-bytes-cso'.repeat(50)); // a size spanning a few blocks
    const iso = buildPspIso({ paramSfo: sfo, icon0: icon });
    const csoPath = writeTempFile('game.cso', buildFakeCso(iso));
    const meta = extractDiscMeta(csoPath);
    assert.equal(meta.sfo.DISC_ID, 'ULES00789');
    assert.equal(meta.sfo.TITLE, 'Dragon Ball Z Shin Budokai 2');
    assert.ok(meta.icon.equals(icon));
});

test('extractDiscMeta — unknown extension -> null', () => {
    assert.equal(extractDiscMeta('/tmp/whatever.txt'), null);
});

test('ppssppDiscId — a disc image keeps its DISC_ID; a .pbp only under PPSSPP\'s own homebrew rule', () => {
    assert.equal(ppssppDiscId({ DISC_ID: ' ULES00789 ' }, '/r/game.iso'), 'ULES00789');
    assert.equal(ppssppDiscId({ DISC_ID: 'UCJS10041' }, '/r/game.cso'), 'UCJS10041');
    assert.equal(ppssppDiscId({}, '/r/game.iso'), null);
    // mksfo's defaults: every check fails → no id
    assert.equal(ppssppDiscId({ DISC_ID: 'UCJS10041', PSP_SYSTEM_VER: '1.00' }, '/g/EBOOT.PBP'), null);
    assert.equal(ppssppDiscId({ DISC_ID: 'UCJS10041' }, '/g/EBOOT.PBP'), null);
    // any one check holding keeps it: DISC_TOTAL, a non-homebrew prefix, a region outside the set, a system version ≥ 5
    assert.equal(ppssppDiscId({ DISC_ID: 'NPUH10117', DISC_TOTAL: 1 }, '/g/EBOOT.PBP'), 'NPUH10117');
    assert.equal(ppssppDiscId({ DISC_ID: 'SLUS20001' }, '/g/x.pbp'), 'SLUS20001');
    assert.equal(ppssppDiscId({ DISC_ID: 'ULBS00001' }, '/g/x.pbp'), 'ULBS00001');
    assert.equal(ppssppDiscId({ DISC_ID: 'NPEZ00001', PSP_SYSTEM_VER: '6.20' }, '/g/x.pbp'), 'NPEZ00001');
    assert.equal(ppssppDiscId({ DISC_ID: 'ULJ' }, '/g/x.pbp'), 'ULJ', 'too short for a region: kept, as PPSSPP does');
});
