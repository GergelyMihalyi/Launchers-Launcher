'use strict';

// lib/emu-setup/bios-catalog.js — recognizing a BIOS by MD5 + size, a PS2 BIOS by its ROMVER, a key file by name. The MD5 path runs
// against a small stand-in catalog (a real BIOS cannot be part of the repo): `fs.readFileSync` answers for the catalog file ONCE, while
// the module loads it lazily; the real data/bios-catalog.json is checked on its own below.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { buildFakePs2Bios } = require('../helpers/fixtures.js');
const { identifyBiosFile, ps2RomVer, worthHashing, KEY_FILES, MAX_BIOS_BYTES } = require('../../lib/emu-setup/bios-catalog.js');
const { BIOS_SYSTEM_LABELS } = require('../../lib/emu-setup/emu-setup-status.js');

const FAKE_BIOS = Buffer.from('a stand-in PS1 BIOS image');
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
{
    const realRead = fs.readFileSync;
    fs.readFileSync = (p, ...rest) => (String(p).endsWith('bios-catalog.json')
        ? JSON.stringify({ files: [{ system: 'psx', md5: md5(FAKE_BIOS), size: FAKE_BIOS.length, names: ['scph5501.bin', 'scph7003.bin'] }] })
        : realRead(p, ...rest));
    try { worthHashing(1); } finally { fs.readFileSync = realRead; }
}

test('identifyBiosFile — MD5 + size hit → the system and every name the catalog knows', () => {
    const hit = identifyBiosFile('/x/anything.bin', FAKE_BIOS);
    assert.deepEqual(hit, { kind: 'bios', system: 'psx', names: ['scph5501.bin', 'scph7003.bin'], md5: md5(FAKE_BIOS) });
    assert.equal(identifyBiosFile('/x/other.bin', Buffer.from('something else')), null);
    assert.equal(identifyBiosFile('/x/anything.bin', null), null, 'not read → only a key file can match');
});

test('identifyBiosFile — a key file by its name (any case)', () => {
    assert.deepEqual(identifyBiosFile('/b/prod.keys', null), { kind: 'key', system: 'switch', names: ['prod.keys'] });
    assert.deepEqual(identifyBiosFile('/b/Keys.TXT', null), { kind: 'key', system: 'wiiu', names: ['keys.txt'] });
    assert.deepEqual(Object.keys(KEY_FILES).sort(), ['keys.txt', 'prod.keys', 'title.keys']);
});

test('identifyBiosFile — a PS2 dump missing from the catalog: by its ROMVER, under its own name', () => {
    const img = buildFakePs2Bios('0230AC20080220');
    assert.deepEqual(identifyBiosFile('/b/ps2-0230a-20080220.bin', img),
        { kind: 'bios', system: 'ps2', names: ['ps2-0230a-20080220.bin'], md5: md5(img) });
    assert.equal(identifyBiosFile('/b/random.bin', Buffer.alloc(4 * 1024 * 1024)), null, '4 MiB without a ROMDIR');
});

test('ps2RomVer — version and region from the ROMDIR; garbage → null', () => {
    assert.deepEqual(ps2RomVer(buildFakePs2Bios('0200EC20040614')), { version: '2.00', region: 'E' });
    assert.deepEqual(ps2RomVer(buildFakePs2Bios('0160JC20020207')), { version: '1.60', region: 'J' });
    assert.equal(ps2RomVer(buildFakePs2Bios('garbage-romver')), null);
    assert.equal(ps2RomVer(Buffer.alloc(16)), null);
    assert.equal(ps2RomVer(/** @type {any} */ ('not a buffer')), null);
});

test('worthHashing — only the catalog sizes and the PS2 image size, up to the cap', () => {
    assert.equal(worthHashing(FAKE_BIOS.length), true);
    assert.equal(worthHashing(4 * 1024 * 1024), true);
    assert.equal(worthHashing(12345), false);
    assert.equal(worthHashing(0), false);
    assert.equal(worthHashing(MAX_BIOS_BYTES + 1), false);
});

test('data/bios-catalog.json — well-formed, systems the checklist can name', () => {
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'bios-catalog.json'), 'utf8'));
    assert.match(String(data.source), /System\.dat/);
    assert.ok(data.files.length > 50);
    for (const f of data.files) {
        assert.match(f.md5, /^[0-9a-f]{32}$/);
        assert.ok(Number.isInteger(f.size) && f.size > 0 && f.size <= MAX_BIOS_BYTES, `${f.names[0]}: size`);
        assert.ok(f.names.length > 0 && f.names.every((n) => typeof n === 'string' && n && !n.startsWith('/')));
        assert.ok(BIOS_SYSTEM_LABELS[f.system], `${f.system}: no checklist label`);
    }
});
