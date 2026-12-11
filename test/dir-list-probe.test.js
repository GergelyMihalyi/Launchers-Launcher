'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { tmpDir } = require('./helpers/fs.js');

const { listDirOutOfProcess, listSubdirsOutOfProcess, parseListing } = require('../lib/dir-list-probe.js');

test('listSubdirsOutOfProcess — only the folders, without hidden / junk ones, sorted; a symlinked folder counts', async () => {
    const root = tmpDir('gl-dirlist-');
    for (const d of ['Zelda', 'alpha', '.hidden', '$RECYCLE.BIN']) fs.mkdirSync(path.join(root, d));
    fs.writeFileSync(path.join(root, 'not-a-dir.txt'), 'x');
    const elsewhere = tmpDir('gl-dirlist-target-');
    fs.symlinkSync(elsewhere, path.join(root, 'linked'));
    fs.symlinkSync(path.join(root, 'missing'), path.join(root, 'broken'));
    const res = await listSubdirsOutOfProcess(root);
    assert.equal(res.ok, true);
    assert.deepEqual(res.dirs.map((d) => d.name), ['alpha', 'linked', 'Zelda']);
    assert.equal(res.dirs[0].path, path.join(root, 'alpha'));
    assert.equal(res.path, path.resolve(root));
    assert.equal(res.parent, path.dirname(path.resolve(root)));
});

test('listSubdirsOutOfProcess — the file-system root has no parent; a missing folder / a file is ok: false', async () => {
    assert.equal((await listSubdirsOutOfProcess('/')).parent, null);
    const root = tmpDir('gl-dirlist-');
    fs.writeFileSync(path.join(root, 'f'), 'x');
    assert.deepEqual(await listSubdirsOutOfProcess(path.join(root, 'nope')), { ok: false, path: path.join(root, 'nope'), parent: null, dirs: [] });
    assert.equal((await listSubdirsOutOfProcess(path.join(root, 'f'))).ok, false);
});

test('listDirOutOfProcess — files with their mtime; odd names stay one entry', async () => {
    const root = tmpDir('gl-dirlist-');
    const odd = "a b'$(x)\nc.png";
    fs.writeFileSync(path.join(root, odd), 'x');
    fs.utimesSync(path.join(root, odd), 1000, 1000);
    fs.mkdirSync(path.join(root, 'sub'));
    const res = await listDirOutOfProcess(root, 'file');
    assert.deepEqual(res, { ok: true, entries: [{ name: odd, mtimeMs: 1000000 }] });
});

test('listDirOutOfProcess — no answer in time: ok false, the whole process group killed', async () => {
    let child;
    const spawnFn = (cmd, args, opts) => { child = spawn('sh', ['-c', 'sleep 30 | cat'], opts); return child; };
    const res = await listDirOutOfProcess('/g', 'dir', { timeoutMs: 200, spawnFn });
    assert.deepEqual(res, { ok: false, entries: [] });
    await new Promise((r) => (child.exitCode !== null || child.signalCode ? r() : child.on('exit', r)));
    assert.equal(child.signalCode, 'SIGKILL');
});

test('parseListing — garbage gives no entry, never throws', () => {
    assert.deepEqual(parseListing(''), []);
    assert.deepEqual(parseListing('nonsense\0 \0x y\0'), [{ name: 'y', mtimeMs: 0 }]);
});
