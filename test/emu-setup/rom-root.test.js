'use strict';

// lib/emu-setup/rom-root.js — the game folder's pure rules: suggestion, validity, BIOS folder, the missing layout, the flatpak permission plan.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
    knownRomRoots, suggestedRomRoot, validRomRoot, biosSiblingOf, biosDirFor, romRootDirsFor, missingLayoutDirs, planRootGrants,
} = require('../../lib/emu-setup/rom-root.js');
const { EMU_SYSTEMS } = require('../../lib/emu-setup/emu-systems.js');

test('suggestedRomRoot — the first known layout that is there, else ~/ROMs to be created', () => {
    const home = '/home/u';
    assert.deepEqual(suggestedRomRoot(() => false, home), { path: path.join(home, 'ROMs'), exists: false });
    const there = new Set([path.join(home, 'retrodeck', 'roms')]);
    assert.deepEqual(suggestedRomRoot((d) => there.has(d), home), { path: path.join(home, 'retrodeck', 'roms'), exists: true });
    there.add(path.join(home, 'Emulation', 'roms'));
    assert.deepEqual(suggestedRomRoot((d) => there.has(d), home), { path: path.join(home, 'Emulation', 'roms'), exists: true }, 'EmuDeck before RetroDECK');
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

test('biosDirFor — the chosen one, the EmuDeck sibling of a `roms` folder when it is there, else <root>/bios', () => {
    const roms = '/data/Emulation/roms';
    assert.equal(biosSiblingOf(roms), '/data/Emulation/bios');
    assert.equal(biosSiblingOf('/data/ROMs'), '');
    assert.equal(biosDirFor(roms, '', false), path.join(roms, 'bios'), 'no sibling yet');
    assert.equal(biosDirFor(roms, '', true), '/data/Emulation/bios');
    assert.equal(biosDirFor('/data/ROMs', '', true), '/data/ROMs/bios', 'not a `roms` folder: no sibling');
    assert.equal(biosDirFor(roms, '/data/bios', true), '/data/bios');
    assert.equal(biosDirFor('', '', false), '');
    assert.equal(biosDirFor('', '/data/bios', false), '/data/bios');
});

test('romRootDirsFor — the system folders under the root (whether they exist or not)', () => {
    assert.deepEqual(romRootDirsFor('dolphin', '/g'), ['/g/gc', '/g/wii']);
    assert.deepEqual(romRootDirsFor('dolphin', ''), []);
    assert.deepEqual(romRootDirsFor('steam', '/g'), []);
});

test('missingLayoutDirs — the game folder, the system folders and the BIOS folder that are not there', () => {
    const root = '/g/ROMs';
    const all = missingLayoutDirs(root, '/g/ROMs/bios', new Set());
    assert.equal(all.length, EMU_SYSTEMS.length + 2);
    assert.equal(all[0], root);
    const existing = new Set([root, ...EMU_SYSTEMS.map((s) => path.join(root, s.folder))]);
    assert.deepEqual(missingLayoutDirs(root, '/g/ROMs/bios', existing), ['/g/ROMs/bios']);
    assert.deepEqual(missingLayoutDirs(root, '', existing), []);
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
