'use strict';

// lib/emu-setup/rom-root-probe.js — the game folder looked at / made out of process: real path, entries per folder, the BIOS folder,
// the timeout that kills the whole process group (a `ls` stuck on a sleeping NAS is a grandchild of the `sh`).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { tmpDir, mkdirp, writeFile } = require('../helpers/fs.js');
const { probeDirs, makeDirs, inspectRomRoot, resolveBiosDir } = require('../../lib/emu-setup/rom-root-probe.js');
const { EMU_SYSTEMS } = require('../../lib/emu-setup/emu-systems.js');

test('probeDirs — the real path, the non-hidden entries of the folders that are there; a missing one has no entry', async () => {
    const base = tmpDir();
    const target = mkdirp(path.join(base, 'target'));
    fs.symlinkSync(target, path.join(base, 'link'));
    writeFile(target, 'snes/a.sfc', 'x');
    writeFile(target, 'snes/b.sfc', 'x');
    writeFile(target, 'snes/.hidden', 'x');
    mkdirp(path.join(target, 'gba'));
    const link = path.join(base, 'link');
    const dirs = [path.join(link, 'snes'), path.join(link, 'gba'), path.join(link, 'psx'), path.join(link, 'snes', 'a.sfc')];
    const res = await probeDirs(link, dirs);
    assert.equal(res.ok, true);
    assert.equal(res.real, fs.realpathSync(target));
    assert.deepEqual([...res.entries], [[dirs[0], 2], [dirs[1], 0]], 'a file is not a folder');
    assert.deepEqual(await probeDirs('', []), { ok: true, real: '', entries: new Map() }, 'nothing asked: no process');
    assert.equal((await probeDirs(path.join(base, 'missing'), [])).real, '');
});

test('probeDirs — odd names stay arguments (spaces, quotes, a leading dash, a newline-free `$(…)`)', async () => {
    const base = tmpDir();
    const odd = mkdirp(path.join(base, `-x 'q' "d" $(touch pwned)`));
    writeFile(odd, 'game.iso', 'x');
    const res = await probeDirs(odd, [odd]);
    assert.equal(res.real, odd);
    assert.equal(res.entries.get(odd), 1);
    assert.equal(fs.existsSync(path.join(process.cwd(), 'pwned')), false);
});

test('probeDirs — no answer in time: ok false, the WHOLE process group killed (a stuck grandchild included)', async () => {
    let child = null;
    const spawnFn = (cmd, args, opts) => { child = spawn('sh', ['-c', 'sleep 30 | cat'], opts); return child; };
    const t0 = Date.now();
    const res = await probeDirs('/g', ['/g/snes'], { timeoutMs: 200, spawnFn });
    assert.deepEqual(res, { ok: false, real: '', entries: new Map() });
    assert.ok(Date.now() - t0 < 2000);
    await new Promise((r) => setTimeout(r, 200));
    assert.throws(() => process.kill(-child.pid, 0), { code: 'ESRCH' }, 'no member of the group is left');
});

test('probeDirs — a spawn that throws / errors: ok false, never rejects', async () => {
    assert.equal((await probeDirs('/g', [], { spawnFn: () => { throw new Error('EAGAIN'); } })).ok, false);
    const spawnFn = (cmd, args, opts) => spawn('/nonexistent/sh', [], opts);
    assert.equal((await probeDirs('/g', [], { spawnFn })).ok, false);
});

test('makeDirs — makes the folders with their parents; a folder that cannot be made → ok false with the reason', async () => {
    const base = tmpDir();
    const a = path.join(base, 'ROMs', 'snes');
    assert.deepEqual(await makeDirs([a, path.join(base, 'bios')]), { ok: true });
    assert.ok(fs.statSync(a).isDirectory());
    writeFile(base, 'file', 'x');
    const res = await makeDirs([path.join(base, 'file', 'ROMs')]);
    assert.equal(res.ok, false);
    assert.ok(res.error);
    assert.deepEqual(await makeDirs([]), { ok: true });
});

test('inspectRomRoot — counts per system folder, the folders that are there, the EmuDeck BIOS sibling', async () => {
    const base = tmpDir();
    const root = mkdirp(path.join(base, 'Emulation', 'roms'));
    writeFile(root, 'snes/a.sfc', 'x');
    mkdirp(path.join(root, 'gba'));
    let layout = await inspectRomRoot(root, '');
    assert.equal(layout.ok, true);
    assert.deepEqual(layout.counts, { snes: 1, gba: 0 });
    assert.ok(layout.dirs.has(root));
    assert.equal(layout.biosDir, path.join(root, 'bios'), 'no sibling yet');
    mkdirp(path.join(base, 'Emulation', 'bios'));
    layout = await inspectRomRoot(root, '', { extraDirs: [path.join(base, 'other')] });
    assert.equal(layout.biosDir, path.join(base, 'Emulation', 'bios'));
    assert.equal(layout.dirs.has(path.join(base, 'other')), false);
    assert.equal(await resolveBiosDir(root, ''), path.join(base, 'Emulation', 'bios'));
    assert.equal(await resolveBiosDir(root, '/data/bios'), '/data/bios');
});

test('inspectRomRoot — no game folder: nothing counted; a probe with no answer: ok false, the folder itself as its real path', async () => {
    const none = await inspectRomRoot('', '');
    assert.deepEqual(none.counts, {});
    assert.equal(none.biosDir, '');
    const asked = [];
    const probe = async (root, dirs) => { asked.push(dirs.length); return { ok: false, real: '', entries: new Map() }; };
    const res = await inspectRomRoot('/mnt/nas/roms', '', { probe });
    assert.equal(res.ok, false);
    assert.equal(res.real, '/mnt/nas/roms');
    assert.deepEqual(res.counts, {});
    assert.equal(asked[0], EMU_SYSTEMS.length + 3, 'the root, every system folder, the sibling and <root>/bios in ONE probe');
});
