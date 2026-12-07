'use strict';

// lib/launchers/shared/pbp-reader.js — the `.pbp` package's embedded PARAM.SFO + ICON0.PNG (PPSSPP's PSP games, DuckStation's PS1
// eboots); the PARAM.SFO parser itself is in param-sfo.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const { buildFakeParamSfo, buildFakePbp } = require('../../helpers/fixtures.js');
const { extractPbpMeta } = require('../../../lib/launchers/shared/pbp-reader.js');

const writeTemp = (name, buf) => writeFile(tmpDir('gl-pbp-'), name, buf);

test('extractPbpMeta — the embedded PARAM.SFO + ICON0.PNG extracted', () => {
    const sfo = buildFakeParamSfo({ DISC_ID: 'NPUH10086', TITLE: 'Homebrew Test' });
    const icon = Buffer.from('fake-icon-bytes');
    const meta = extractPbpMeta(writeTemp('EBOOT.PBP', buildFakePbp({ paramSfo: sfo, icon0: icon })));
    assert.equal(meta.sfo.DISC_ID, 'NPUH10086');
    assert.equal(meta.sfo.TITLE, 'Homebrew Test');
    assert.ok(meta.icon.equals(icon));
});

test('extractPbpMeta — `icon: false` reads only the PARAM.SFO; the data after it is never read', () => {
    const sfo = buildFakeParamSfo({ DISC_ID: 'SLUS01017', TITLE: 'Alundra 2 - A New Legend Begins' });
    const pbp = Buffer.concat([buildFakePbp({ paramSfo: sfo, icon0: Buffer.from('icon') }), Buffer.alloc(4 * 1024 * 1024)]);
    const file = writeTemp('EBOOT.PBP', pbp);
    const origRead = fs.readSync;
    let bytes = 0;
    fs.readSync = (fd, buf, off, len, pos) => { bytes += len; return origRead(fd, buf, off, len, pos); };
    let meta;
    try {
        meta = extractPbpMeta(file, { icon: false });
    } finally {
        fs.readSync = origRead;
    }
    assert.equal(meta.sfo.DISC_ID, 'SLUS01017');
    assert.equal(meta.icon, null);
    assert.equal(bytes, 40 + sfo.length);
});

test('extractPbpMeta — bad magic / too short / missing file → null; an oversized section is skipped', () => {
    assert.equal(extractPbpMeta(writeTemp('bad.pbp', Buffer.from('not-a-pbp-file'))), null);
    assert.equal(extractPbpMeta(writeTemp('short.pbp', Buffer.from([0x00, 0x50, 0x42, 0x50]))), null);
    assert.equal(extractPbpMeta('/nonexistent/x.pbp'), null);
    const header = buildFakePbp({ paramSfo: Buffer.alloc(0) }).subarray(0, 40);
    header.writeUInt32LE(40 + 10 * 1024 * 1024, 12); // a 10 MB "PARAM.SFO"
    assert.deepEqual(extractPbpMeta(writeTemp('huge.pbp', header)), { sfo: {}, icon: null });
});

test('the launcher modules re-export the same reader', () => {
    assert.equal(require('../../../lib/launchers/ppsspp-library.js').extractPbpMeta, extractPbpMeta);
});
