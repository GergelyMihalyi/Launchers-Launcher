'use strict';

// lib/launchers/duckstation-library.js — DuckStation (PS1) disc-image discovery (the serial reading itself:
// duckstation-disc.test.js). Serial extraction is a REAL ISO9660 traversal
// (PVD -> root-directory extent -> SYSTEM.CNF entry -> content), for TWO possible
// disc-image geometries: plain 2048 bytes/sector (`.iso`, as with PCSX2) AND raw 2352
// bytes/sector, Mode2/Form1 (`.bin`, the vast majority of the user's collection — per the `.cue`
// `TRACK 01 MODE2/2352` line). `buildFakeRawBin` (-> `buildFakeIso` in `test/helpers/fixtures.js`,
// `rawSectors`) follows the geometry measured on the machine (verified with hexdump: PVD in
// logical sector 16, data offset 24 bytes inside the raw sector).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, withTempHome } = require('../helpers/fs.js');
const { buildFakeIso, serialToBootLine, buildFakeParamSfo, buildFakePbp } = require('../helpers/fixtures.js');
const {
    readGameDirs, duckstationGameId, findInstalledGames,
    duckstationCoverPath, resolveDuckstationCover,
    duckstationThumbnailUrl, ensureDuckstationCovers, coverNamesBySerial, duckstationResourcesDirs, duckstationGameDbMissing,
    duckstationGameArgs,
} = require('../../lib/launchers/duckstation-library.js');
const { scanRecentFor } = require('../../lib/launchers/emulator-sources/emulator-sources.js');

// A PS1 disc image (a SYSTEM.CNF in the root only), either a plain 2048 bytes/sector `.iso` OR
// a raw 2352 bytes/sector (Mode2/Form1) `.bin`, which makes up most of the user's collection.
function buildPs1Disc({ cnfText, noMagic = false, noSystemCnf = false } = {}, rawSectors = false) {
    return buildFakeIso(noSystemCnf ? {} : { 'SYSTEM.CNF': cnfText }, { noMagic, rawSectors });
}
const buildFakeRawBin = (opts) => buildPs1Disc(opts, true);
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test('readGameDirs — reads settings.ini (NOT under inis/, like PCSX2), only existing folders, deduped', () => {
    const configRoot = tmpDir('gl-ds-cfg-');
    const romsDir = tmpDir('gl-ds-roms-');
    fs.writeFileSync(path.join(configRoot, 'settings.ini'), [
        '[GameList]',
        `RecursivePaths = ${romsDir}`,
        `RecursivePaths = ${romsDir}`, // duplicate -> dedup
        'RecursivePaths = /does/not/exist/somewhere',
        '',
    ].join('\n'));
    assert.deepEqual(readGameDirs(configRoot), [romsDir]);
});

test('readGameDirs — the game folder\'s system folders (extraDirs) join the list, also without settings.ini; missing ones dropped', () => {
    const sysDir = tmpDir('gl-duckstation-sys-');
    assert.deepEqual(readGameDirs(tmpDir('gl-duckstation-cfg-'), [sysDir, '/does/not/exist', sysDir]), [sysDir]);
});

test('readGameDirs — an empty list for a missing settings.ini, does not throw', () => {
    assert.deepEqual(readGameDirs(tmpDir('gl-ds-cfg-')), []);
});

test('duckstationGameId — the serial if present; otherwise a stable path-hash substitute', () => {
    assert.equal(duckstationGameId('SLUS-00821', '/roms/x.cue'), 'SLUS-00821');
    const id = duckstationGameId(null, '/roms/no-serial.pbp');
    assert.match(id, /^p:[0-9a-f]{16}$/);
    assert.equal(duckstationGameId(null, '/roms/no-serial.pbp'), id); // deterministic
});

test('findInstalledGames — walking the [GameList] folders, .cue scanned through the referenced .bin + playtime, a bare .bin is skipped', () => {
    const configRoot = tmpDir('gl-ds-cfg-');
    const romsDir = tmpDir('gl-ds-roms-');
    const fakeHome = tmpDir('gl-ds-home-'); // no flatpak install -> gamedb not found
    fs.writeFileSync(path.join(configRoot, 'settings.ini'), `[GameList]\nRecursivePaths = ${romsDir}\n`);
    fs.writeFileSync(path.join(configRoot, 'playtime.dat'), 'SLUS-00821  82  1700000000\n');

    const dir1 = path.join(romsDir, 'Game One');
    fs.mkdirSync(dir1);
    fs.writeFileSync(path.join(dir1, 'Game One.bin'), buildFakeRawBin({ cnfText: serialToBootLine('SLUS-00821') }));
    fs.writeFileSync(path.join(dir1, 'Game One.cue'), 'FILE "Game One.bin" BINARY\n  TRACK 01 MODE2/2352\n');

    const dir2 = path.join(romsDir, 'Game Two');
    fs.mkdirSync(dir2);
    // The .cue refers to "Missing.bin", which is NOT in the folder (a broken cue/bin
    // pairing, cf. the user's "Worms Armageddon" disc) -> no serial can be extracted.
    fs.writeFileSync(path.join(dir2, 'Missing.bin'), buildFakeRawBin({ cnfText: serialToBootLine('ZZZZ-00000') }));
    fs.writeFileSync(path.join(dir2, 'Game Two.cue'), 'FILE "Nope.bin" BINARY\n  TRACK 01 MODE2/2352\n');

    // A bare .bin WITHOUT a .cue -> INTENTIONALLY skipped (no .cue/.chd/.pbp/.iso extension).
    fs.writeFileSync(path.join(romsDir, 'orphan.bin'), 'not a disc-image extension in the scan whitelist');
    fs.writeFileSync(path.join(romsDir, 'readme.txt'), 'not a disc image');

    const games = findInstalledGames(configRoot, fakeHome);
    const names = games.map((g) => g.name).sort();
    assert.deepEqual(names, ['Game One', 'Game Two']);

    const one = games.find((g) => g.name === 'Game One');
    assert.equal(one.serial, 'SLUS-00821');
    assert.equal(one.id, 'SLUS-00821');
    assert.equal(one.lastPlayedAt, 1700000000000);
    assert.match(one.path, /Game One\.cue$/); // the .cue stays the `path` — the DuckStation CLI expects it

    const two = games.find((g) => g.name === 'Game Two');
    assert.equal(two.serial, null);
    assert.equal(two.lastPlayedAt, null);
    assert.match(two.id, /^p:[0-9a-f]{16}$/);
});

test('findInstalledGames — a .pbp package by its PARAM.SFO serial; the gamedb in the AppImage-based flatpak layout gives the name + the cover name', () => {
    const configRoot = tmpDir('gl-ds-cfg-');
    const romsDir = tmpDir('gl-ds-roms-');
    const fakeHome = tmpDir('gl-ds-home-');
    fs.writeFileSync(path.join(configRoot, 'settings.ini'), `[GameList]\nRecursivePaths = ${romsDir}\n`);
    const resources = path.join(fakeHome, '.local/share/flatpak/app/org.duckstation.DuckStation/current/active/files',
        'squashfs-root/usr/bin/resources');
    fs.mkdirSync(resources, { recursive: true });
    fs.writeFileSync(path.join(resources, 'gamedb.yaml'), [
        'SLUS-01017:',
        '  name: "Alundra 2 - A New Legend Begins"',
        '  saveName: "Alundra 2 - A New Legend Begins (USA)"',
        '  compatibility:',
        '    rating: NoIssues',
        'SLUS-00553:',
        '  compatibility:',
        '    rating: NoIssues',
        'SLUS-99999:',
        '  name: "Not This One"',
    ].join('\n'));
    const pbp = (name, fields) => fs.writeFileSync(path.join(romsDir, name), buildFakePbp({ paramSfo: buildFakeParamSfo(fields) }));
    pbp('Alundra 2.pbp', { DISC_ID: 'SLUS01017', TITLE: 'ALUNDRA2' });
    pbp('alundra.pbp', { DISC_ID: 'SLUS00553', TITLE: 'Alundra' }); // a gamedb entry without names → the package title

    const games = findInstalledGames(configRoot, fakeHome);
    const two = games.find((g) => g.serial === 'SLUS-01017');
    assert.equal(two.name, 'Alundra 2 - A New Legend Begins');
    assert.equal(two.coverName, 'Alundra 2 - A New Legend Begins (USA)');
    assert.equal(two.id, 'SLUS-01017');
    const one = games.find((g) => g.serial === 'SLUS-00553');
    assert.equal(one.name, 'Alundra');
    assert.equal('coverName' in one, false);
    assert.equal(duckstationGameDbMissing(fakeHome, configRoot), false);
    assert.equal(duckstationGameDbMissing(tmpDir('gl-ds-home-'), configRoot), true);
    assert.equal(duckstationGameDbMissing(tmpDir('gl-ds-home-'), path.join(configRoot, 'not-set-up')), false); // DuckStation unused
});

test('duckstationResourcesDirs — both flatpak installations, each in the older and the AppImage-based layout, then the native ones', () => {
    const dirs = duckstationResourcesDirs('/h');
    const files = '/h/.local/share/flatpak/app/org.duckstation.DuckStation/current/active/files';
    assert.deepEqual(dirs.slice(0, 2), [`${files}/bin/resources`, `${files}/squashfs-root/usr/bin/resources`]);
    assert.ok(dirs.includes('/var/lib/flatpak/app/org.duckstation.DuckStation/current/active/files/squashfs-root/usr/bin/resources'));
    assert.ok(dirs.includes('/usr/share/duckstation/resources'));
});

test('findInstalledGames — empty list for an empty/missing [GameList]', () => {
    const configRoot = tmpDir('gl-ds-cfg-');
    assert.deepEqual(findInstalledGames(configRoot, configRoot), []);
});

// "Recently played" = the descriptor's derived `recent` over the scanned rows' `playtime.dat` (lib/launchers/emulator-sources/).
test('scanRecentFor(duckstation) — descending by lastPlayedAt, cut to max, recentGames shape', () => {
    const configRoot = tmpDir('gl-ds-cfg-');
    const romsDir = tmpDir('gl-ds-roms-');
    const fakeHome = tmpDir('gl-ds-home-');
    fs.writeFileSync(path.join(configRoot, 'settings.ini'), `[GameList]\nRecursivePaths = ${romsDir}\n`);
    fs.writeFileSync(path.join(configRoot, 'playtime.dat'), [
        'AAAA-11111  10  1600000000',
        'BBBB-22222  20  1700000000',
    ].join('\n'));

    for (const [name, serial] of [['Old', 'AAAA-11111'], ['New', 'BBBB-22222'], ['NeverPlayed', 'CCCC-33333']]) {
        const dir = path.join(romsDir, name);
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, `${name}.bin`), buildFakeRawBin({ cnfText: serialToBootLine(serial) }));
        fs.writeFileSync(path.join(dir, `${name}.cue`), `FILE "${name}.bin" BINARY\n  TRACK 01 MODE2/2352\n`);
    }

    const games = findInstalledGames(configRoot, fakeHome);
    const recent = scanRecentFor('duckstation', games, 5);
    assert.deepEqual(recent.map((r) => r.key), ['duckstation-game-BBBB-22222', 'duckstation-game-AAAA-11111']);
    assert.equal(recent[0].kind, 'duckstation');
    assert.equal(recent[0].params.serial, 'BBBB-22222');
    assert.match(recent[0].params.path, /New\.cue$/);
    // ⚠️ Must be an ISO 8601 STRING, NOT the raw ms-epoch number — in production this made the
    // DuckStation games vanish entirely from the merged "Continue"/"Recently played"
    // lists: mergeRecentGameLists() in lib/recent/usage.js calls Date.parse() on
    // lastLaunchedAt, which gives NaN for a raw number (score 0 -> it would drop to the end of the
    // list, which would have fit, BUT the other ~10 sources had already filled the max before it).
    assert.equal(recent[0].lastLaunchedAt, new Date(1700000000000).toISOString());
    assert.equal(Number.isNaN(Date.parse(recent[0].lastLaunchedAt)), false);

    assert.equal(scanRecentFor('duckstation', games, 1).length, 1);
});

test('duckstationThumbnailUrl — the "Sony - PlayStation" system of the libretro thumbnail server, title-based', () => {
    assert.equal(
        duckstationThumbnailUrl('Crash Bandicoot 3 - Warped (Europe) (En,Fr,De,Es,It)'),
        'https://thumbnails.libretro.com/Sony%20-%20PlayStation/Named_Boxarts/'
        + 'Crash%20Bandicoot%203%20-%20Warped%20(Europe)%20(En%2CFr%2CDe%2CEs%2CIt).png',
    );
});

test('duckstationCoverPath / resolveDuckstationCover — returns only a file that actually exists on disk', () => {
    return withTempHome(() => {
        assert.equal(resolveDuckstationCover('SLUS-00821'), null);
        const dest = duckstationCoverPath('SLUS-00821');
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, 'png-bytes');
        assert.equal(resolveDuckstationCover('SLUS-00821'), dest);
        assert.equal(resolveDuckstationCover(null), null);
    }, 'gl-ds-home-');
});

test('ensureDuckstationCovers — downloads only the entry without a cover that carries serial+name, cover in place', async () => {
    return withTempHome(async () => {
        const calls = [];
        const entries = [
            { name: 'Already has', cover: '/already/there.png', params: { serial: 'AAAA-00000' } },
            { name: 'Street Fighter Alpha 3 (USA)', cover: null, params: { serial: 'SLUS-00821' } },
            { name: 'No serial', cover: null, params: {} },
        ];
        const download = async (url, dest) => { calls.push({ url, dest }); fs.writeFileSync(dest, PNG_BYTES); return true; };

        const n = await ensureDuckstationCovers(entries, { download });

        assert.equal(n, 1);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, duckstationThumbnailUrl('Street Fighter Alpha 3 (USA)'));
        assert.equal(entries[1].cover, calls[0].dest);
        assert.equal(entries[2].cover, null);
    }, 'gl-ds-home-');
});

test('ensureDuckstationCovers — a failed download does not set the cover, does not throw', async () => {
    return withTempHome(async () => {
        const entries = [{ name: 'X', cover: null, params: { serial: 'FFFF-00000' } }];
        const n = await ensureDuckstationCovers(entries, { download: async () => false });
        assert.equal(n, 0);
        assert.equal(entries[0].cover, null);
    }, 'gl-ds-home-');
});

// The launch argument list (the descriptor's `launch.args`, lib/launchers/emulator-sources/).
// `-batch` — a bug fixed in production: without it, on closing the game DuckStation stayed in
// its own main menu, the process did not exit, and the launcher never got control back.
// See the comment of `duckstationGameArgs`.
test('ensureDuckstationCovers — by the region-tagged cover name: the entry\'s own, else the scan\'s by serial, else the name; the mirror after a server miss', async () => {
    return withTempHome(async () => {
        const asked = [];
        const download = async (url, dest) => {
            asked.push(decodeURIComponent(url));
            if (!url.startsWith('https://raw.githubusercontent.com/')) return false;
            fs.writeFileSync(dest, PNG_BYTES);
            return true;
        };
        const entries = [
            { name: 'Alundra 2 - A New Legend Begins', coverName: 'Alundra 2 - A New Legend Begins (USA)', cover: null,
                params: { serial: 'SLUS-01017' } },
            { name: 'Ape Escape', cover: null, params: { serial: 'SCUS-94423' } },
            { name: 'Unknown Game', cover: null, params: { serial: 'SLUS-00001' } },
        ];
        const coverNames = coverNamesBySerial([
            { serial: 'SCUS-94423', coverName: 'Ape Escape (USA)' }, { serial: 'SLUS-00553' }, null,
        ]);
        assert.deepEqual([...coverNames], [['SCUS-94423', 'Ape Escape (USA)']]);

        const n = await ensureDuckstationCovers(entries, { download, coverNames });

        assert.equal(n, 3);
        assert.deepEqual(asked.filter((u) => u.includes('githubusercontent')).map((u) => u.split('/').pop()),
            ['Alundra 2 - A New Legend Begins (USA).png', 'Ape Escape (USA).png', 'Unknown Game.png']);
        assert.ok(asked[0].startsWith('https://thumbnails.libretro.com/Sony - PlayStation/Named_Boxarts/'));
        assert.ok(asked[1].includes('/libretro-thumbnails/Sony_-_PlayStation/master/Named_Boxarts/'));
        assert.equal(entries[1].cover, duckstationCoverPath('SCUS-94423'));
    }, 'gl-ds-home-');
});

test('duckstationGameArgs — flatpak run DuckStation -fullscreen -batch -- <discPath>', () => {
    assert.deepEqual(duckstationGameArgs('/roms/ps1/Street Fighter Alpha 3 (USA).cue'), [
        'run', 'org.duckstation.DuckStation', '-fullscreen', '-batch', '--', '/roms/ps1/Street Fighter Alpha 3 (USA).cue',
    ]);
});

// A fake DuckStation install (the AppImage-based flatpak layout) with the given resources files.
function fakeDuckstationResources(fakeHome, files) {
    const resources = path.join(fakeHome, '.local/share/flatpak/app/org.duckstation.DuckStation/current/active/files',
        'squashfs-root/usr/bin/resources');
    fs.mkdirSync(resources, { recursive: true });
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(resources, name), text);
}

function writeCueDisc(dir, stem, serial) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${stem}.bin`), buildFakeRawBin({ cnfText: serialToBootLine(serial) }));
    fs.writeFileSync(path.join(dir, `${stem}.cue`), `FILE "${stem}.bin" BINARY\n  TRACK 01 MODE2/2352\n`);
    return path.join(dir, `${stem}.cue`);
}

test('findInstalledGames — the discs of a discsets.yaml set: one row, the set name, the last played disc, disc 1\'s id + cover name', () => {
    const configRoot = tmpDir('gl-ds-cfg-');
    const romsDir = tmpDir('gl-ds-roms-');
    const fakeHome = tmpDir('gl-ds-home-');
    fs.writeFileSync(path.join(configRoot, 'settings.ini'), `[GameList]\nRecursivePaths = ${romsDir}\n`);
    fs.writeFileSync(path.join(configRoot, 'playtime.dat'), 'SLUS-00594  100  1700000000\nSLUS-00776  50  1700009000\n');
    fakeDuckstationResources(fakeHome, {
        'gamedb.yaml': [
            'SLUS-00594:', '  name: "Metal Gear Solid (Disc 1)"', '  saveName: "Metal Gear Solid (USA) (Disc 1)"',
            'SLUS-00776:', '  name: "Metal Gear Solid (Disc 2)"', '  saveName: "Metal Gear Solid (USA) (Disc 2)"',
        ].join('\n'),
        'discsets.yaml': ['- name: "Metal Gear Solid"', '  saveName: "Metal Gear Solid (USA)"', '  serials:',
            '    - SLUS-00594', '    - SLUS-00776', ''].join('\n'),
    });
    // the user's real naming: no "(Disc N)" brackets — the set comes from the serials
    const dir = path.join(romsDir, 'Metal Gear Solid [PS]');
    writeCueDisc(dir, 'Metal Gear Solid disc 1', 'SLUS-00594');
    const disc2 = writeCueDisc(dir, 'Metal Gear Solid disc 2', 'SLUS-00776');

    const games = findInstalledGames(configRoot, fakeHome);
    assert.equal(games.length, 1);
    const [mgs] = games;
    assert.equal(mgs.name, 'Metal Gear Solid');
    assert.equal(mgs.id, 'SLUS-00594');
    assert.equal(mgs.serial, 'SLUS-00594');
    assert.equal(mgs.coverName, 'Metal Gear Solid (USA) (Disc 1)');
    assert.equal(mgs.path, disc2);
    assert.equal(mgs.lastPlayedAt, 1700009000000);
    assert.equal(mgs.discs, 2);
});

test('findInstalledGames — an .m3u is the row (its discs, also in a hidden subfolder, gone); an .m3u without readable discs by file name', () => {
    const configRoot = tmpDir('gl-ds-cfg-');
    const romsDir = tmpDir('gl-ds-roms-');
    const fakeHome = tmpDir('gl-ds-home-'); // no gamedb / discsets
    fs.writeFileSync(path.join(configRoot, 'settings.ini'), `[GameList]\nRecursivePaths = ${romsDir}\n`);
    writeCueDisc(romsDir, 'Riven (Disc 1)', 'SLUS-00535');
    writeCueDisc(path.join(romsDir, '.discs', 'deep', 'er', 'est'), 'Riven (Disc 2)', 'SLUS-00563'); // below the walk depth
    fs.writeFileSync(path.join(romsDir, 'Riven.m3u'), 'Riven (Disc 1).cue\r\n.discs/deep/er/est/Riven (Disc 2).cue\r\n');
    fs.writeFileSync(path.join(romsDir, 'Broken Set.m3u'), 'nothing-here.cue\n');
    writeCueDisc(romsDir, 'Single', 'SLUS-00999');

    const games = findInstalledGames(configRoot, fakeHome);
    assert.deepEqual(games.map((g) => g.name), ['Broken Set', 'Riven', 'Single']);
    const riven = games.find((g) => g.name === 'Riven');
    assert.equal(riven.path, path.join(romsDir, 'Riven.m3u'));
    assert.equal(riven.serial, 'SLUS-00535');
    assert.equal(riven.discs, 2);
    const broken = games.find((g) => g.name === 'Broken Set');
    assert.equal(broken.serial, null);
    assert.match(broken.id, /^p:[0-9a-f]{16}$/);
    assert.deepEqual(duckstationGameArgs(riven.path).slice(-2), ['--', riven.path]);
});
