'use strict';

// lib/launchers/shared/disc-image-reader.js — a disc image as a logical reader: every sector geometry candidate, the Nero lead-in, a
// CSO / ZSO by its magic, and `null` for anything that is not ISO9660.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../../helpers/fs.js');
const { buildFakeIso, buildFakeCso } = require('../../helpers/fixtures.js');
const { GEOMETRY_CANDIDATES, withDiscImageReader } = require('../../../lib/launchers/shared/disc-image-reader.js');
const { readRootFile } = require('../../../lib/launchers/shared/iso9660.js');

// a file bigger than one sector, so the raw readers must stitch the 2048-byte pieces together
const CNF = `BOOT2 = cdrom0:\\SLUS_200.01;1\r\n${'VER = 1.00\r\n'.repeat(300)}`;
const TREE = { 'SYSTEM.CNF': CNF };

function write(name, buf) {
    const p = path.join(tmpDir('gl-disc-img-'), name);
    fs.writeFileSync(p, buf);
    return p;
}

const readCnf = (p) => withDiscImageReader(p, (reader) => readRootFile(reader, 'SYSTEM.CNF', 8192));

test('withDiscImageReader — every geometry candidate is found from its PVD and read back exactly', () => {
    for (const geo of GEOMETRY_CANDIDATES) {
        const p = write('x.img', buildFakeIso(TREE, { sectorSize: geo.sectorSize, dataOffset: geo.dataOffset, lead: geo.lead }));
        const cnf = readCnf(p);
        assert.ok(cnf, JSON.stringify(geo));
        assert.equal(cnf.toString('latin1'), CNF, JSON.stringify(geo));
    }
});

test('withDiscImageReader — a CSO / ZSO goes through the block reader (magic, not extension)', () => {
    assert.equal(readCnf(write('x.iso', buildFakeCso(buildFakeIso(TREE)))).toString('latin1'), CNF);
    assert.equal(readCnf(write('x.zso', buildFakeCso(buildFakeIso(TREE), { magic: 'ZISO' }))).toString('latin1'), CNF);
});

test('withDiscImageReader — not ISO9660 (a CHD head, a bare PVD-less image, text), a missing file, a throwing callback -> null', () => {
    assert.equal(readCnf(write('x.chd', Buffer.concat([Buffer.from('MComprHD'), Buffer.alloc(80000)]))), null);
    assert.equal(readCnf(write('x.iso', buildFakeIso(TREE, { noMagic: true }))), null);
    assert.equal(readCnf(write('x.bin', Buffer.from('hello'))), null);
    assert.equal(readCnf('/does/not/exist.iso'), null);
    assert.equal(withDiscImageReader(write('y.iso', buildFakeIso(TREE)), () => { throw new Error('boom'); }), null);
});
