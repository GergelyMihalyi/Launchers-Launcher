'use strict';

// tools/rom-dedupe/rom-identity.js — the on-disk content identity of a ROM file (zip members from the Central Directory, a bare file's CRC).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { tmpDir } = require('../../helpers/fs.js');
const { buildFakeZip } = require('../../helpers/fixtures.js');
const { fileIdentity } = require('../../../tools/rom-dedupe/rom-identity.js');

const hex = (n) => (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
const ROM = Buffer.from('NES\x1a a tiny rom body for the test');

test('fileIdentity — a zip with one member and the bare ROM have the same signature', async () => {
    const dir = tmpDir('gl-rom-identity-');
    fs.writeFileSync(path.join(dir, 'a.zip'), buildFakeZip([{ name: 'a.nes', data: ROM, method: 8 }]));
    fs.writeFileSync(path.join(dir, 'a.nes'), ROM);
    const zip = await fileIdentity(path.join(dir, 'a.zip'));
    const bare = await fileIdentity(path.join(dir, 'a.nes'));
    assert.equal(zip.ok && bare.ok, true);
    assert.equal(zip.signature, bare.signature);
    assert.deepEqual(zip.members.get('a.nes'), { crc: hex(zlib.crc32(ROM)), size: ROM.length });
    assert.deepEqual(bare.members.get(''), { crc: hex(zlib.crc32(ROM)), size: ROM.length });
});

test('fileIdentity — an extra member changes the signature; `whole` adds the zip\'s own CRC (a byte-identical zip only)', async () => {
    const dir = tmpDir('gl-rom-identity-');
    const one = buildFakeZip([{ name: 'rom1', data: ROM }]);
    fs.writeFileSync(path.join(dir, 'one.zip'), one);
    fs.writeFileSync(path.join(dir, 'two.zip'), buildFakeZip([{ name: 'rom1', data: ROM }, { name: 'rom2', data: Buffer.from('x') }]));
    assert.notEqual((await fileIdentity(path.join(dir, 'one.zip'))).signature, (await fileIdentity(path.join(dir, 'two.zip'))).signature);
    const whole = await fileIdentity(path.join(dir, 'one.zip'), { whole: true });
    assert.equal(whole.signature, `zip ${hex(zlib.crc32(one))}:${one.length}`);
    assert.equal(whole.members.get('').crc, hex(zlib.crc32(one)));
    assert.ok(whole.members.has('rom1'), 'the members stay for the per-entry check');
});

test('fileIdentity — missing / 7z / not a readable zip / a folder → not ok, with the reason', async () => {
    const dir = tmpDir('gl-rom-identity-');
    fs.writeFileSync(path.join(dir, 'a.7z'), 'x');
    fs.writeFileSync(path.join(dir, 'bad.zip'), 'not a zip at all');
    fs.mkdirSync(path.join(dir, 'folder.nes'));
    assert.deepEqual(await fileIdentity(path.join(dir, 'gone.nes')), { ok: false, why: 'missing' });
    assert.deepEqual(await fileIdentity(path.join(dir, 'a.7z')), { ok: false, why: 'unsupported' });
    assert.deepEqual(await fileIdentity(path.join(dir, 'bad.zip')), { ok: false, why: 'unsupported' });
    assert.deepEqual(await fileIdentity(path.join(dir, 'folder.nes')), { ok: false, why: 'unreadable' });
});
