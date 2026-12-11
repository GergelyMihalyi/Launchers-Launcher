'use strict';

// lib/fs-read.js — the never-throwing reads: JSON (BOM tolerated) / text → null on failure, an exact byte range or null.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('./helpers/fs.js');
const { readJsonSync, readJson, readTextSync, readText, readAt, readParsedSync } = require('../lib/fs-read.js');

test('readJsonSync / readJson: parsed, a BOM tolerated; missing or invalid → null', async () => {
    const dir = tmpDir();
    const ok = path.join(dir, 'ok.json');
    const bom = path.join(dir, 'bom.json');
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(ok, '{"a":1}');
    fs.writeFileSync(bom, '﻿{"b":2}');
    fs.writeFileSync(bad, '{ nope');
    assert.deepEqual(readJsonSync(ok), { a: 1 });
    assert.deepEqual(readJsonSync(bom), { b: 2 });
    assert.equal(readJsonSync(bad), null);
    assert.equal(readJsonSync(path.join(dir, 'missing.json')), null);
    assert.deepEqual(await readJson(bom), { b: 2 });
    assert.equal(await readJson(bad), null);
    assert.equal(await readJson(dir), null); // a folder
});

test('readTextSync / readText: the text, or null', async () => {
    const dir = tmpDir();
    const f = path.join(dir, 'a.txt');
    fs.writeFileSync(f, 'héllo');
    assert.equal(readTextSync(f), 'héllo');
    assert.equal(await readText(f), 'héllo');
    assert.equal(readTextSync(path.join(dir, 'x')), null);
    assert.equal(await readText(path.join(dir, 'x')), null);
});

test('readAt: exactly the asked bytes, null past the end or on a closed fd', () => {
    const f = path.join(tmpDir(), 'bin');
    fs.writeFileSync(f, Buffer.from([0, 1, 2, 3, 4, 5]));
    const fd = fs.openSync(f, 'r');
    try {
        assert.deepEqual([...readAt(fd, 2, 3)], [2, 3, 4]);
        assert.equal(readAt(fd, 4, 3), null);
    } finally {
        fs.closeSync(fd);
    }
    assert.equal(readAt(fd, 0, 1), null);
});

test('readParsedSync — parsed once per change (mtime + size); missing / a throwing parse → the fallback, not remembered', () => {
    const file = path.join(tmpDir('gl-parsed-'), 'playtime.dat');
    let parses = 0;
    const parse = (buf) => { parses++; if (buf.toString() === 'bad') throw new Error('bad'); return buf.toString().length; };
    assert.equal(readParsedSync(file, parse, () => -1), -1);
    fs.writeFileSync(file, 'abc');
    assert.equal(readParsedSync(file, parse, () => -1), 3);
    assert.equal(readParsedSync(file, parse, () => -1), 3);
    assert.equal(parses, 1);
    fs.writeFileSync(file, 'abcdef');
    assert.equal(readParsedSync(file, parse, () => -1), 6);
    fs.writeFileSync(file, 'bad');
    assert.equal(readParsedSync(file, parse, () => -1), -1);
    assert.equal(readParsedSync(file, parse, () => -1), -1);
    assert.equal(parses, 4, 'a failed parse is tried again');
});
