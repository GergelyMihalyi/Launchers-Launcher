'use strict';

// lib/games/metadata/emulator-screenshots.js — where each emulator saves its own screenshots + how a file names its game. The file
// names below are the ones the emulators' sources build (read 2026-12-04), not guesses.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const { listScreenshots } = require('../../../lib/games/metadata/local-screenshots.js');
const shots = require('../../../lib/games/metadata/emulator-screenshots.js');

/** The base names the locator's folders give, sorted (the order by mtime is local-screenshots.test.js's concern). */
async function names(dirs) {
    const res = await listScreenshots(await dirs);
    return res ? res.full.map((f) => path.basename(f)).sort() : [];
}

test('retroarch — `<ROM name>-YYMMDD-HHMMSS.png` in `screenshot_directory`; a packed ROM by the member (or the archive) name', async () => {
    const root = tmpDir('gl-es-ra-');
    const dir = path.join(root, 'screenshots');
    writeFile(root, 'retroarch.cfg', `screenshot_directory = "${dir}"\nauto_screenshot_filename = "true"\n`);
    for (const n of ['Super Metroid (USA)-261204-101500.png', 'Super Metroid (USA)-261204-101501.png', 'Super Metroid (USA) [Hack]-261204-101500.png',
        'Super Metroid (USA).png', 'game-261204-101500.png', 'pack-261204-101500.png', 'Zelda-261204-101500.png']) writeFile(dir, n, 'png');
    assert.deepEqual(await names(shots.retroarchShotDirs(root, '/roms/snes/Super Metroid (USA).sfc')),
        ['Super Metroid (USA)-261204-101500.png', 'Super Metroid (USA)-261204-101501.png']);
    assert.deepEqual(await names(shots.retroarchShotDirs(root, '/roms/pack.zip#folder/game.sfc')),
        ['game-261204-101500.png', 'pack-261204-101500.png']);
    assert.deepEqual(await shots.retroarchShotDirs(root, ''), []);
    assert.deepEqual(await shots.retroarchShotDirs('', '/roms/x.sfc'), []);
});

test('retroarch — empty / `default` folder or `screenshots_in_content_dir` → next to the ROM; sorted by content → the ROM folder\'s name; undated names', async () => {
    const roms = tmpDir('gl-es-ra-roms-');
    const rom = path.join(roms, 'snes', 'Mario.sfc');
    writeFile(roms, 'snes/Mario-261204-101500.png', 'png');
    writeFile(roms, 'snes/Mario.png', 'a cover the user put there');
    const root = tmpDir('gl-es-ra-cfg-');
    writeFile(root, 'retroarch.cfg', 'screenshot_directory = "default"\n');
    assert.deepEqual(await names(shots.retroarchShotDirs(root, rom)), ['Mario-261204-101500.png']);
    // the ROM's own folder may be a sleeping NAS: it is listed out of process (lib/dir-list-probe.js)
    assert.equal((await shots.retroarchShotDirs(root, rom))[0].gameFolder, true);
    writeFile(root, 'retroarch.cfg', `screenshot_directory = "~/elsewhere"\nscreenshots_in_content_dir = "true"\n`);
    assert.deepEqual(await names(shots.retroarchShotDirs(root, rom)), ['Mario-261204-101500.png']);
    const sorted = tmpDir('gl-es-ra-sorted-');
    writeFile(sorted, 'snes/Mario-261204-101500.png', 'png');
    writeFile(sorted, 'Mario-261204-101501.png', 'png'); // not the sorted subfolder
    writeFile(root, 'retroarch.cfg', `screenshot_directory = "${sorted}"\nsort_screenshots_by_content_enable = "true"\n`);
    assert.deepEqual(await names(shots.retroarchShotDirs(root, rom)), ['Mario-261204-101500.png']);
    writeFile(root, 'retroarch.cfg', 'auto_screenshot_filename = "false"\n');
    assert.deepEqual(await names(shots.retroarchShotDirs(root, rom)), ['Mario.png']);
    const home = tmpDir('gl-es-ra-home-');
    writeFile(home, 'shots/Mario-261204-101500.png', 'png');
    writeFile(root, 'retroarch.cfg', 'screenshot_directory = "~/shots"\n');
    assert.deepEqual(await names(shots.retroarchShotDirs(root, rom, home)), ['Mario-261204-101500.png']);
    assert.equal((await shots.retroarchShotDirs(root, rom, home))[0].gameFolder, false);
});

test('pcsx2 — by the serial in `<title>_<SERIAL>_<YYYYMMDDHHMMSS>.<ext>`, in `[Folders] Snapshots` + its "organize by game" subfolders', async () => {
    const root = tmpDir('gl-es-pcsx2-');
    writeFile(root, 'inis/PCSX2.ini', '[Folders]\nSnapshots = snaps\n');
    writeFile(root, 'snaps/Shadow of the Colossus_SCUS-97472_20261204153012.png', 'png');
    writeFile(root, 'snaps/Shadow of the Colossus_SCUS-97472_20261204153012_(2).jpg', 'jpg');
    writeFile(root, 'snaps/ワンダと巨像/ワンダと巨像_SCUS-97472_20261204153013.webp', 'webp');
    writeFile(root, 'snaps/Ico_SCUS-97113_20261204153012.png', 'png');
    writeFile(root, 'snaps/Shadow of the Colossus_SCUS-974720_20261204153012.png', 'png'); // another serial
    assert.deepEqual(await names(shots.pcsx2ShotDirs(root, 'SCUS-97472')), [
        'Shadow of the Colossus_SCUS-97472_20261204153012.png', 'Shadow of the Colossus_SCUS-97472_20261204153012_(2).jpg',
        'ワンダと巨像_SCUS-97472_20261204153013.webp',
    ]);
    // a moved folder (absolute) + no serial → nothing
    const moved = tmpDir('gl-es-pcsx2-moved-');
    writeFile(moved, 'Ico_SCUS-97113_20261204153012.png', 'png');
    writeFile(root, 'inis/PCSX2.ini', `[Folders]\nSnapshots = ${moved}\n`);
    assert.deepEqual(await names(shots.pcsx2ShotDirs(root, 'SCUS-97113')), ['Ico_SCUS-97113_20261204153012.png']);
    assert.deepEqual(await shots.pcsx2ShotDirs(root, null), []);
});

test('duckstation — `<title> YYYY-MM-DD-HH-MM-SS.<ext>` (+ ` (N)`) in `[Folders] Screenshots`, or the `<title>/` subfolder; `/` `*` sanitized', async () => {
    const root = tmpDir('gl-es-duck-');
    writeFile(root, 'settings.ini', '[Folders]\nScreenshots = screenshots\n');
    for (const n of ['Crash Bandicoot 2026-12-04-15-30-12.png', 'Crash Bandicoot 2026-12-04-15-30-12 (1).png', 'Crash Bandicoot 2 2026-12-04-15-30-12.png',
        '2026-12-04-15-30-12.png', 'Crash Bandicoot/2026-12-04-15-31-00.jpg', 'Crash Bandicoot/Crash Bandicoot 2026-12-04-15-32-00.webp',
        'AC_DC Game_ 2026-12-04-15-30-12.png']) writeFile(path.join(root, 'screenshots'), n, 'img');
    assert.deepEqual(await names(shots.duckstationShotDirs(root, 'Crash Bandicoot')), [
        '2026-12-04-15-31-00.jpg', 'Crash Bandicoot 2026-12-04-15-30-12 (1).png', 'Crash Bandicoot 2026-12-04-15-30-12.png',
        'Crash Bandicoot 2026-12-04-15-32-00.webp',
    ]);
    assert.deepEqual(await names(shots.duckstationShotDirs(root, 'AC/DC Game*')), ['AC_DC Game_ 2026-12-04-15-30-12.png']);
    assert.deepEqual(await shots.duckstationShotDirs(root, ''), []);
});

test('ppsspp — `PSP/SCREENSHOT/<DISC_ID>_NNNNN.<jpg|png>`; no disc id (homebrew) → none', async () => {
    const root = tmpDir('gl-es-ppsspp-');
    for (const n of ['ULUS10041_00000.jpg', 'ULUS10041_00001.png', 'ULUS10041_0001.jpg', 'ULES00151_00000.jpg', '.reporting.jpg']) {
        writeFile(root, `PSP/SCREENSHOT/${n}`, 'img');
    }
    assert.deepEqual(await names(shots.ppssppShotDirs(root, 'ULUS10041')), ['ULUS10041_00000.jpg', 'ULUS10041_00001.png']);
    assert.deepEqual(shots.ppssppShotDirs(root, null), []);
});

test('dolphin — data `ScreenShots/<GAMEID>/` + the old flat `<GAMEID>-<n>.png`; a path-like id is refused', async () => {
    const data = tmpDir('gl-es-dolphin-');
    for (const n of ['GALE01/GALE01_2026-12-04_15-30-12.png', 'GALE01/GALE01_2026-12-04_15-30-12_1.png', 'GALE01-1.png', 'GALE01_2026-12-04_15-00-00.png',
        'GALE011-1.png', 'RMGE01/RMGE01_2026-12-04_15-30-12.png']) writeFile(path.join(data, 'ScreenShots'), n, 'png');
    assert.deepEqual(await names(shots.dolphinShotDirs(data, 'GALE01')), [
        'GALE01-1.png', 'GALE01_2026-12-04_15-00-00.png', 'GALE01_2026-12-04_15-30-12.png', 'GALE01_2026-12-04_15-30-12_1.png',
    ]);
    assert.deepEqual(shots.dolphinShotDirs(data, '../x'), []);
    assert.deepEqual(shots.dolphinShotDirs(data, '..'), []);
});

test('rpcs3 — `screenshots/<TITLE_ID>/`; an invalid id → none', async () => {
    const root = tmpDir('gl-es-rpcs3-');
    writeFile(root, 'screenshots/BLUS30443/BLUS30443_screenshot_2026_12_04_15_30_12.png', 'png');
    writeFile(root, 'screenshots/NPUB30910/NPUB30910_screenshot_2026_12_04_15_30_12.png', 'png');
    assert.deepEqual(await names(shots.rpcs3ShotDirs(root, 'BLUS30443')), ['BLUS30443_screenshot_2026_12_04_15_30_12.png']);
    assert.deepEqual(shots.rpcs3ShotDirs(root, '../BLUS30443'), []);
});

test('ryujinx — `screenshots/<title>_YYYY-MM-DD_HH-MM-SS.png` by Ryujinx\'s own title (metadata.json), else the shown name', async () => {
    const root = tmpDir('gl-es-ryujinx-');
    writeFile(root, 'games/0100000000010000/gui/metadata.json', JSON.stringify({ title: 'SUPER MARIO ODYSSEY', favorite: false }));
    for (const n of ['SUPER MARIO ODYSSEY_2026-12-04_15-30-12.png', 'Super Mario Odyssey_2026-12-04_15-30-13.png', 'Fire Emblem_ Three Houses_2026-12-04_15-30-12.png',
        'SUPER MARIO ODYSSEY 2_2026-12-04_15-30-12.png', '2026-12-04_15-30-12.png']) writeFile(path.join(root, 'screenshots'), n, 'png');
    assert.deepEqual(await names(shots.ryujinxShotDirs(root, '0100000000010000', 'Mario Odyssey')),
        ['SUPER MARIO ODYSSEY_2026-12-04_15-30-12.png', 'Super Mario Odyssey_2026-12-04_15-30-13.png']);
    // not opened in Ryujinx yet → the shown name; its `/` is sanitized like Ryujinx does
    assert.deepEqual(await names(shots.ryujinxShotDirs(root, '010055d009f78000', 'Fire Emblem/ Three Houses')),
        ['Fire Emblem_ Three Houses_2026-12-04_15-30-12.png']);
    assert.deepEqual(await shots.ryujinxShotDirs(root, null, ''), []);
});
