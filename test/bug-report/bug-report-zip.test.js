'use strict';

// lib/bug-report/bug-report-zip.js — the zip writer, read back with the scanners' zip reader and the system's `unzip`.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { tmpDir } = require('../helpers/fs.js');
const { buildZip, dosDateTime } = require('../../lib/bug-report/bug-report-zip.js');
const { listZipEntriesFromFile, extractZipEntry } = require('../../lib/launchers/shared/zip-reader.js');

const ENTRIES = [
    { name: 'README.txt', data: 'hello\n' },
    { name: 'logs/café-ünïcode.log', data: 'x'.repeat(100000) },
    { name: 'empty.json', data: Buffer.alloc(0) },
];

async function writeZip() {
    const file = path.join(tmpDir('gl-zip-'), 'out.zip');
    fs.writeFileSync(file, await buildZip(ENTRIES, { now: new Date(2026, 11, 4, 16, 20, 31) }));
    return file;
}

test('every entry reads back byte-identical (deflate, UTF-8 names)', async () => {
    const file = await writeZip();
    const buf = fs.readFileSync(file);
    const listed = listZipEntriesFromFile(file);
    assert.deepEqual(listed.map((e) => e.name), ENTRIES.map((e) => e.name));
    for (const e of ENTRIES) {
        const got = extractZipEntry(buf, listed.find((l) => l.name === e.name));
        assert.equal(got.toString('utf8'), Buffer.from(e.data).toString('utf8'), e.name);
    }
    assert.ok(buf.length < 2000, `deflated: ${buf.length} bytes`);
});

test('the system unzip accepts it (CRC, sizes, central directory)', { skip: spawnSync('unzip', ['-v']).error && 'no unzip' }, async () => {
    const file = await writeZip();
    const res = spawnSync('unzip', ['-t', file], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.match(res.stdout, /No errors detected/);
});

test('dosDateTime — local time with 2-second steps; before 1980 is clamped', () => {
    const { time, date } = dosDateTime(new Date(2026, 11, 4, 16, 20, 31));
    assert.equal(time, (16 << 11) | (20 << 5) | 15);
    assert.equal(date, ((2026 - 1980) << 9) | (12 << 5) | 4);
    assert.equal(dosDateTime(new Date(1970, 0, 1)).date >> 9, 0);
});
