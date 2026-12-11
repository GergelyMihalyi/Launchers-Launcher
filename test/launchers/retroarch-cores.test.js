'use strict';

// lib/launchers/retroarch-cores.js — which installed libretro core launches a RetroArch system: the fixed table checked on disk, then an
// installed core whose info file names the system.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers/fs.js');
const {
    coreForSystem, systemsForCore, corePathForSystem, installedCoreForSystem, coreInfoDatabases,
} = require('../../lib/launchers/retroarch-cores.js');

test('coreForSystem — gives the installed core file name for a known system, null for an unknown one', () => {
    assert.equal(coreForSystem('Nintendo - Nintendo Entertainment System'), 'mesen_libretro.so');
    assert.equal(coreForSystem('Sega - Mega Drive - Genesis'), 'genesis_plus_gx_libretro.so');
    // No PSP core installed on the machine (PSP is handled by a separate PPSSPP launcher).
    assert.equal(coreForSystem('Sony - PlayStation Portable'), null);
    assert.equal(coreForSystem('Unknown Rendszer'), null);
});

test('systemsForCore — the systems of one core file (a multi-system core: all of them)', () => {
    assert.deepEqual(systemsForCore('mednafen_supafaust_libretro.so'), ['Nintendo - Super Nintendo Entertainment System']);
    assert.equal(systemsForCore('genesis_plus_gx_libretro.so').length, 4);
    assert.deepEqual(systemsForCore('DETECT'), []);
});

test('corePathForSystem — gives a path only if the core file is actually on disk', () => {
    const root = tmpDir('gl-ra-cores-');
    fs.mkdirSync(path.join(root, 'cores'));
    fs.writeFileSync(path.join(root, 'cores', 'mesen_libretro.so'), '');

    // `[]` = do not look at the machine's real system libretro / core info folders (machine-independent test).
    assert.equal(
        corePathForSystem(root, 'Nintendo - Nintendo Entertainment System', [], []),
        path.join(root, 'cores', 'mesen_libretro.so'),
    );
    // Listed in the table, but the file is not on disk (e.g. a removed core) -> null.
    assert.equal(corePathForSystem(root, 'Nintendo - Nintendo 64', [], []), null);
    assert.equal(corePathForSystem(root, 'Unknown Rendszer', [], []), null);
});

test('corePathForSystem — native distro package: also searches the libretro folder of the system (after cores/)', () => {
    const root = tmpDir('gl-ra-cores-');
    const sysDir = tmpDir('gl-ra-syscores-');
    fs.writeFileSync(path.join(sysDir, 'mesen_libretro.so'), '');
    assert.equal(corePathForSystem(root, 'Nintendo - Nintendo Entertainment System', [sysDir]),
        path.join(sysDir, 'mesen_libretro.so'));
    fs.mkdirSync(path.join(root, 'cores'));
    fs.writeFileSync(path.join(root, 'cores', 'mesen_libretro.so'), '');
    assert.equal(corePathForSystem(root, 'Nintendo - Nintendo Entertainment System', [sysDir]),
        path.join(root, 'cores', 'mesen_libretro.so'));
});

test('installedCoreForSystem / corePathForSystem — a core of the online updater whose info file names the system', () => {
    const root = tmpDir('gl-ra-cores-');
    const infoDir = tmpDir('gl-ra-info-');
    fs.mkdirSync(path.join(root, 'cores'));
    fs.writeFileSync(path.join(root, 'cores', 'snes9x_libretro.so'), '');
    fs.writeFileSync(path.join(root, 'cores', 'genesis_plus_gx_libretro.so'), '');
    fs.writeFileSync(path.join(infoDir, 'snes9x_libretro.info'), 'display_name = "Snes9x"\ndatabase = "Nintendo - Super Nintendo Entertainment System"\n');
    fs.writeFileSync(path.join(root, 'cores', 'genesis_plus_gx_libretro.info'),
        'database = "Sega - Mega Drive - Genesis|Sega - Mega-CD - Sega CD|Sega - Game Gear"\n');
    assert.equal(installedCoreForSystem(root, 'Sega - Mega-CD - Sega CD', [infoDir]), path.join(root, 'cores', 'genesis_plus_gx_libretro.so'));
    assert.equal(installedCoreForSystem(root, 'Nintendo - Super Nintendo Entertainment System', [infoDir]),
        path.join(root, 'cores', 'snes9x_libretro.so'));
    assert.equal(installedCoreForSystem(root, 'Nintendo - Nintendo 64', [infoDir]), null);
    assert.equal(installedCoreForSystem(path.join(root, 'missing'), 'Sega - Game Gear', [infoDir], [path.join(root, 'missing', 'cores')]), null);
    // the table's core is missing → the installed one with a matching info file
    assert.equal(corePathForSystem(root, 'Nintendo - Super Nintendo Entertainment System', [], [infoDir]),
        path.join(root, 'cores', 'snes9x_libretro.so'));
});

test('coreInfoDatabases — the systems of the database line', () => {
    assert.deepEqual(coreInfoDatabases('a = "b"\ndatabase = "X | Y|Z"\n'), ['X', 'Y', 'Z']);
    assert.deepEqual(coreInfoDatabases('nothing'), []);
});

test('installedCoreForSystem — a ROM in no playlist: the history names its system by the core\'s display name (Mesen: "NES / Famicom")', () => {
    const root = tmpDir('gl-ra-cores-');
    fs.mkdirSync(path.join(root, 'cores'));
    fs.writeFileSync(path.join(root, 'cores', 'mesen_libretro.so'), '');
    fs.writeFileSync(path.join(root, 'cores', 'mesen_libretro.info'),
        'display_name = "Nintendo - NES / Famicom (Mesen)"\ndatabase = "Nintendo - Nintendo Entertainment System|Nintendo - Family Computer Disk System"\n');
    assert.equal(corePathForSystem(root, 'Nintendo - NES / Famicom', [], []), path.join(root, 'cores', 'mesen_libretro.so'));
});

test('installedCoreForSystem — a distro-packaged core in the system libretro folder (no cores/ in the config root)', () => {
    const root = tmpDir('gl-ra-native-');
    const sysDir = tmpDir('gl-ra-sys-');
    const infoDir = tmpDir('gl-ra-info-');
    fs.writeFileSync(path.join(sysDir, 'nestopia_libretro.so'), '');
    fs.writeFileSync(path.join(infoDir, 'nestopia_libretro.info'), 'database = "Nintendo - Nintendo Entertainment System"\n');
    assert.equal(corePathForSystem(root, 'Nintendo - Nintendo Entertainment System', [sysDir], [infoDir]), path.join(sysDir, 'nestopia_libretro.so'));
});
