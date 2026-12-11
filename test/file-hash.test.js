'use strict';

// lib/file-hash.js — the streamed sha256 of a file.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { tmpDir, writeFile } = require('./helpers/fs.js');
const { sha256File } = require('../lib/file-hash.js');

test('sha256File — the hex digest of the content; a missing file rejects', async () => {
    const dir = tmpDir();
    const content = 'x'.repeat(200000); // several stream chunks
    const f = writeFile(dir, 'big.bin', content);
    assert.equal(await sha256File(f), crypto.createHash('sha256').update(content).digest('hex'));
    await assert.rejects(sha256File(path.join(dir, 'none.bin')));
});
