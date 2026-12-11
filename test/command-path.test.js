'use strict';

// lib/command-path.js — the `which` lookup without spawning `which` (the RPCS3 updater, the launch scope).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, writeFile } = require('./helpers/fs.js');
const { resolveOnPath } = require('../lib/command-path.js');

test('resolveOnPath — the first executable file on PATH; absolute only when it is one; relative-with-slash never', () => {
    const dir = tmpDir('gl-cmd-path-');
    const exe = writeFile(dir, 'rpcs3', 'x');
    fs.chmodSync(exe, 0o755);
    writeFile(dir, 'plain', 'x'); // not executable
    fs.mkdirSync(path.join(dir, 'folder'));
    assert.equal(resolveOnPath('rpcs3', `/nonexistent${path.delimiter}${dir}`), exe);
    assert.equal(resolveOnPath(exe, ''), exe);
    assert.equal(resolveOnPath('/abs/rpcs3', ''), null, 'a missing absolute path');
    assert.equal(resolveOnPath('plain', dir), null, 'not executable');
    assert.equal(resolveOnPath(path.join(dir, 'plain'), ''), null);
    assert.equal(resolveOnPath('folder', dir), null, 'a folder is not an executable');
    assert.equal(resolveOnPath('nope', dir), null);
    assert.equal(resolveOnPath('./rpcs3', dir), null, 'depends on the working folder');
    assert.equal(resolveOnPath('', dir), null);
});
