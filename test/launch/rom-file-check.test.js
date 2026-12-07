'use strict';

// lib/launch/rom-file-check.js — "does the game file exist" in a `test -e` process with a timeout (a sleeping NAS must not freeze main).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const { romFileStatus } = require('../../lib/launch/rom-file-check.js');

test('romFileStatus — a real file: ok; a missing one (also in a missing folder): missing', async () => {
    const dir = tmpDir();
    const rom = writeFile(dir, 'Game (USA).iso', 'x');
    assert.equal(await romFileStatus(rom), 'ok');
    assert.equal(await romFileStatus(path.join(dir, 'nope.iso')), 'missing');
    assert.equal(await romFileStatus(path.join(dir, 'no-dir', 'nope.iso')), 'missing');
});

test('romFileStatus — the check killed at its timeout: unreachable; asked with the timeout + SIGKILL', async () => {
    const seen = [];
    const run = (cmd, args, opts, cb) => { seen.push({ cmd, args, opts }); cb(Object.assign(new Error('killed'), { killed: true, signal: 'SIGKILL', code: null })); };
    assert.equal(await romFileStatus('/mnt/nas/x.iso', { timeoutMs: 1234, run }), 'unreachable');
    assert.deepEqual(seen, [{ cmd: 'test', args: ['-e', '/mnt/nas/x.iso'], opts: { timeout: 1234, killSignal: 'SIGKILL' } }]);
});

test('romFileStatus — the check could not run (no `test`, a throwing spawn): unknown, never throws', async () => {
    const enoent = (cmd, args, opts, cb) => cb(Object.assign(new Error('spawn test ENOENT'), { code: 'ENOENT' }));
    assert.equal(await romFileStatus('/x.iso', { run: enoent }), 'unknown');
    const throwing = () => { throw new Error('EAGAIN'); };
    assert.equal(await romFileStatus('/x.iso', { run: throwing }), 'unknown');
});
