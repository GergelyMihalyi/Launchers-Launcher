'use strict';

// lib/emu-setup/rom-root.js — the game folder: suggestion, validity, BIOS folder, creation, the flatpak permission plan, file counts.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir, mkdirp, writeFile } = require('../helpers/fs.js');
const {
    knownRomRoots, suggestedRomRoot, validRomRoot, biosDirFor, romRootDirsFor, createRomRoot, planRootGrants, realDir, folderEntryCounts,
} = require('../../lib/emu-setup/rom-root.js');
const { EMU_SYSTEMS } = require('../../lib/emu-setup/emu-systems.js');

test('suggestedRomRoot — the first existing known layout, else ~/ROMs to be created', () => {
    const home = tmpDir();
    assert.deepEqual(suggestedRomRoot(home), { path: path.join(home, 'ROMs'), exists: false });
    mkdirp(path.join(home, 'retrodeck', 'roms'));
    assert.deepEqual(suggestedRomRoot(home), { path: path.join(home, 'retrodeck', 'roms'), exists: true });
    mkdirp(path.join(home, 'Emulation', 'roms'));
    assert.deepEqual(suggestedRomRoot(home), { path: path.join(home, 'Emulation', 'roms'), exists: true }, 'EmuDeck before RetroDECK');
    assert.equal(knownRomRoots(home)[0], path.join(home, 'ROMs'));
});

test('validRomRoot — the flatpak permission rule (absolute, normalized, deep enough, not $HOME / a system folder)', () => {
    const home = '/home/u';
    assert.equal(validRomRoot('/home/u/ROMs', home), '/home/u/ROMs');
    assert.equal(validRomRoot('/mnt/games/roms', home), '/mnt/games/roms');
    for (const bad of ['/home/u', '/mnt', 'ROMs', '/home/u/../x', '/usr/share/roms', '', null, 42]) {
        assert.equal(validRomRoot(bad, home), null, String(bad));
    }
});

test('biosDirFor — the chosen one, the EmuDeck sibling of a `roms` folder when it exists, else <root>/bios', () => {
    const base = tmpDir();
    const roms = mkdirp(path.join(base, 'Emulation', 'roms'));
    assert.equal(biosDirFor(roms, ''), path.join(roms, 'bios'), 'no sibling yet');
    mkdirp(path.join(base, 'Emulation', 'bios'));
    assert.equal(biosDirFor(roms, ''), path.join(base, 'Emulation', 'bios'));
    assert.equal(biosDirFor(roms, '/data/bios'), '/data/bios');
    assert.equal(biosDirFor('', ''), '');
    assert.equal(biosDirFor('', '/data/bios'), '/data/bios');
});

test('romRootDirsFor — the system folders under the root (whether they exist or not)', () => {
    assert.deepEqual(romRootDirsFor('dolphin', '/g'), ['/g/gc', '/g/wii']);
    assert.deepEqual(romRootDirsFor('dolphin', ''), []);
    assert.deepEqual(romRootDirsFor('steam', '/g'), []);
});

test('createRomRoot — every system folder + the BIOS folder; existing ones are left alone', () => {
    const root = path.join(tmpDir(), 'ROMs');
    const res = createRomRoot(root, path.join(root, 'bios'));
    assert.equal(res.ok, true);
    assert.equal(res.created, EMU_SYSTEMS.length + 2);
    for (const s of EMU_SYSTEMS) assert.ok(fs.statSync(path.join(root, s.folder)).isDirectory());
    writeFile(root, 'snes/game.sfc', 'x');
    assert.deepEqual(createRomRoot(root, path.join(root, 'bios')), { ok: true, created: 0 });
    assert.ok(fs.existsSync(path.join(root, 'snes', 'game.sfc')));
});

test('createRomRoot — a folder that cannot be made → ok: false with the error', () => {
    const base = tmpDir();
    writeFile(base, 'file', 'x');
    const res = createRomRoot(path.join(base, 'file', 'ROMs'), '');
    assert.equal(res.ok, false);
    assert.ok(res.error);
});

test('planRootGrants — one permission per app for the whole game folder, only for the folders the sandbox cannot see', () => {
    const items = [
        { appId: 'org.duckstation.DuckStation', dir: '/g/psx', visible: false },
        { appId: 'net.pcsx2.PCSX2', dir: '/g/ps2', visible: true },
        { appId: 'org.DolphinEmu.dolphin-emu', dir: '/g/gc', visible: false },
        { appId: 'org.DolphinEmu.dolphin-emu', dir: '/g/wii', visible: false },
        { appId: 'org.DolphinEmu.dolphin-emu', dir: '/elsewhere/gc', visible: false }, // the emulator's own list → not ours
    ];
    assert.deepEqual(planRootGrants(items, '/g', '/g'), [
        { appId: 'org.duckstation.DuckStation', dir: '/g' },
        { appId: 'org.DolphinEmu.dolphin-emu', dir: '/g' },
    ]);
    assert.deepEqual(planRootGrants(items, '', ''), []);
    assert.deepEqual(planRootGrants(null, '/g', '/g'), []);
});

test('planRootGrants — a symlinked game folder is granted by its target, a system folder linked out of it by its own target', () => {
    const items = [
        { appId: 'a.b.C', dir: '/home/u/ROMs/psx', real: '/mnt/disk/roms/psx', visible: false },
        { appId: 'a.b.C', dir: '/home/u/ROMs/nds', real: '/mnt/other/nds', visible: false },
    ];
    assert.deepEqual(planRootGrants(items, '/home/u/ROMs', '/mnt/disk/roms'), [
        { appId: 'a.b.C', dir: '/mnt/disk/roms' },
        { appId: 'a.b.C', dir: '/mnt/other/nds' },
    ]);
});

test('folderEntryCounts — non-hidden entries per existing system folder', async () => {
    const root = tmpDir();
    writeFile(root, 'snes/a.sfc', 'x');
    writeFile(root, 'snes/b.sfc', 'x');
    writeFile(root, 'snes/.hidden', 'x');
    mkdirp(path.join(root, 'gba'));
    const counts = await folderEntryCounts(root);
    assert.equal(counts.snes, 2);
    assert.equal(counts.gba, 0);
    assert.equal(counts.psx, undefined);
    assert.deepEqual(await folderEntryCounts(''), {});
});

test('realDir — a symlink resolves, a missing path stays as it is', () => {
    const base = tmpDir();
    const target = mkdirp(path.join(base, 'target'));
    fs.symlinkSync(target, path.join(base, 'link'));
    assert.equal(realDir(path.join(base, 'link')), fs.realpathSync(target));
    assert.equal(realDir(path.join(base, 'missing')), path.join(base, 'missing'));
});
