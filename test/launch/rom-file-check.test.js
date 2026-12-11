'use strict';

// lib/launch/rom-file-check.js — "does the game file exist" (`test`) and "what is at the path" (`stat`) in a process with a timeout (a
// sleeping NAS must not freeze main).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const { romFileStatus, romFileInfo } = require('../../lib/launch/rom-file-check.js');

test('romFileStatus — a real file: ok; a missing one (also in a missing folder): missing', async () => {
    const dir = tmpDir();
    const rom = writeFile(dir, 'Game (USA).iso', 'x');
    assert.equal(await romFileStatus(rom), 'ok');
    assert.equal(await romFileStatus(path.join(dir, 'nope.iso')), 'missing');
    assert.equal(await romFileStatus(path.join(dir, 'no-dir', 'nope.iso')), 'missing');
});

test('romFileStatus — regularFile: a folder of that name is missing (test -f), a file ok; default test -e accepts the folder', async () => {
    const dir = tmpDir();
    const rom = writeFile(dir, 'Game.iso', 'x');
    const folder = path.join(dir, 'Folder.iso');
    require('node:fs').mkdirSync(folder);
    assert.equal(await romFileStatus(rom, { regularFile: true }), 'ok');
    assert.equal(await romFileStatus(folder, { regularFile: true }), 'missing');
    assert.equal(await romFileStatus(folder), 'ok');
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

test('romFileInfo — a file with its size, a folder (also through a symlink), a missing path', async () => {
    const dir = tmpDir();
    const rom = writeFile(dir, 'Game (USA).iso', Buffer.alloc(4321));
    const fs = require('node:fs');
    fs.symlinkSync(rom, path.join(dir, 'link.iso'));
    assert.deepEqual(await romFileInfo(rom), { status: 'ok', isDir: false, sizeBytes: 4321 });
    assert.deepEqual(await romFileInfo(path.join(dir, 'link.iso')), { status: 'ok', isDir: false, sizeBytes: 4321 });
    assert.deepEqual(await romFileInfo(dir), { status: 'ok', isDir: true, sizeBytes: null });
    assert.deepEqual(await romFileInfo(path.join(dir, 'nope.iso')), { status: 'missing', isDir: false, sizeBytes: null });
    assert.equal((await romFileInfo(writeFile(dir, 'empty.iso', ''))).sizeBytes, 0, '`regular empty file` is a file too');
});

test('romFileInfo — killed at its timeout: unreachable; junk output: unknown; a throwing spawn: unknown', async () => {
    const seen = [];
    const killed = (cmd, args, opts, cb) => { seen.push({ cmd, args, timeout: opts.timeout, killSignal: opts.killSignal }); cb(Object.assign(new Error('killed'), { killed: true, signal: 'SIGKILL' })); };
    assert.equal((await romFileInfo('/mnt/nas/x.iso', { timeoutMs: 99, run: killed })).status, 'unreachable');
    assert.deepEqual(seen, [{ cmd: 'stat', args: ['-L', '-c', '%F|%s', '--', '/mnt/nas/x.iso'], timeout: 99, killSignal: 'SIGKILL' }]);
    const junk = (cmd, args, opts, cb) => cb(null, 'garbage\n');
    assert.equal((await romFileInfo('/x.iso', { run: junk })).status, 'unknown');
    assert.equal((await romFileInfo('/x.iso', { run: () => { throw new Error('EAGAIN'); } })).status, 'unknown');
});
