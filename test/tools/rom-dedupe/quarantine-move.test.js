'use strict';

// tools/rom-dedupe/quarantine-move.js — moving files into a run folder (mirrored path, manifest) and back.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../../helpers/fs.js');
const {
    runDirName, quarantinePath, moveFile, startRun, quarantineFile, readManifest, restoreRun,
} = require('../../../tools/rom-dedupe/quarantine-move.js');

function setup() {
    const dir = tmpDir('gl-quarantine-');
    const roms = path.join(dir, 'roms');
    fs.mkdirSync(path.join(roms, 'a'), { recursive: true });
    fs.mkdirSync(path.join(roms, 'b'), { recursive: true });
    fs.writeFileSync(path.join(roms, 'a', 'x.nes'), 'rom');
    fs.writeFileSync(path.join(roms, 'b', 'x.nes'), 'rom');
    return { dir, keeper: path.join(roms, 'a', 'x.nes'), copy: path.join(roms, 'b', 'x.nes'), q: path.join(dir, 'quarantine') };
}

test('runDirName / quarantinePath — a dated run folder, the original absolute path mirrored below it', () => {
    assert.equal(runDirName(new Date(2026, 11, 6, 9, 5, 7)), 'run-2026-12-06_090507');
    assert.equal(quarantinePath('/q/run-1', '/mnt/roms/a b/x.zip'), '/q/run-1/mnt/roms/a b/x.zip');
});

test('startRun — writes the manifest header; a second run in the same second gets its own folder', () => {
    const { q } = setup();
    const now = new Date(2026, 11, 6, 9, 5, 7);
    const r1 = startRun(q, { playlistsDir: '/ra/playlists', now });
    const r2 = startRun(q, { playlistsDir: '/ra/playlists', now });
    assert.equal(path.basename(r1), 'run-2026-12-06_090507');
    assert.equal(path.basename(r2), 'run-2026-12-06_090507-2');
    assert.deepEqual(readManifest(r1).map((r) => [r.type, r.playlistsDir]), [['run', '/ra/playlists']]);
});

test('quarantineFile + restoreRun — the copy moves out and back; the manifest records it', () => {
    const { keeper, copy, q } = setup();
    const run = startRun(q, { playlistsDir: '/ra' });
    const { to, copied } = quarantineFile(run, { file: copy, keeper, refs: [{ playlist: '/ra/S.lpl', path: copy, index: 3 }] });
    assert.equal(copied, false);
    assert.equal(to, quarantinePath(run, copy));
    assert.equal(fs.existsSync(copy), false);
    assert.equal(fs.readFileSync(to, 'utf8'), 'rom');
    const [, move] = readManifest(run);
    assert.deepEqual(move, { type: 'move', from: copy, to, keeper, refs: [{ playlist: '/ra/S.lpl', path: copy }] });

    const res = restoreRun(run);
    assert.deepEqual(res.restored, [copy]);
    assert.equal(fs.readFileSync(copy, 'utf8'), 'rom');
    assert.deepEqual(restoreRun(run).alreadyBack, [copy], 'a second restore changes nothing');
    assert.equal(readManifest(run).filter((r) => r.type === 'restored').length, 2);
});

test('quarantineFile — refuses when the copy that stays is gone; moveFile never overwrites', () => {
    const { keeper, copy, q } = setup();
    const run = startRun(q, { playlistsDir: '/ra' });
    fs.rmSync(keeper);
    assert.throws(() => quarantineFile(run, { file: copy, keeper, refs: [] }), /the copy that stays is gone/);
    assert.equal(fs.existsSync(copy), true);
    fs.writeFileSync(keeper, 'other');
    assert.throws(() => moveFile(copy, keeper), /already exists/);
    assert.equal(fs.readFileSync(keeper, 'utf8'), 'other');
});

test('quarantineFile — a path of the keeper itself (a symlinked folder): the keeper would go too → the move is undone', () => {
    const { dir, keeper, q } = setup();
    const alias = path.join(dir, 'alias');
    fs.symlinkSync(path.dirname(keeper), alias);
    const run = startRun(q, { playlistsDir: '/ra' });
    const viaAlias = path.join(alias, 'x.nes');
    assert.throws(() => quarantineFile(run, { file: viaAlias, keeper, refs: [] }), /went with the move/);
    assert.equal(fs.readFileSync(keeper, 'utf8'), 'rom', 'the keeper is back');
    assert.equal(readManifest(run).filter((r) => r.type === 'move').length, 0, 'nothing recorded');
});

test('moveFile — across file systems (EXDEV) it copies, then deletes the original', (t) => {
    const { copy, dir } = setup();
    const to = path.join(dir, 'elsewhere', 'x.nes');
    t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); });
    assert.deepEqual(moveFile(copy, to), { copied: true });
    assert.equal(fs.existsSync(copy), false);
    assert.equal(fs.readFileSync(to, 'utf8'), 'rom');
});

test('moveFile — EXDEV and the original cannot be deleted (a read-only share): the copy is removed again, the original stays', (t) => {
    const { copy, dir } = setup();
    const to = path.join(dir, 'elsewhere', 'x.nes');
    t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); });
    t.mock.method(fs, 'unlinkSync', () => { throw Object.assign(new Error('read-only'), { code: 'EROFS' }); });
    assert.throws(() => moveFile(copy, to), /read-only/);
    assert.equal(fs.existsSync(copy), true);
    assert.equal(fs.existsSync(to), false);
});

test('restoreRun — a file missing from both places is reported, not invented', () => {
    const { keeper, copy, q } = setup();
    const run = startRun(q, { playlistsDir: '/ra' });
    const { to } = quarantineFile(run, { file: copy, keeper, refs: [] });
    fs.rmSync(to);
    assert.deepEqual(restoreRun(run).missing, [copy]);
});
