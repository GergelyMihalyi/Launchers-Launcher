'use strict';

// lib/launchers/pcsx2-library.js — PCSX2 (PS2) disc-image discovery.
// The serial extraction (SYSTEM.CNF, no crypto) is covered on a synthetic, minimal
// ISO9660 image (`buildPs2Iso` -> `buildFakeIso` in `test/helpers/fixtures.js`) — it follows the
// structure of a "Shadow of the Colossus.ISO" found on the machine (PVD -> root-directory extent ->
// SYSTEM.CNF entry); the other containers wrap the same image (the readers themselves:
// test/launchers/shared/disc-image-reader.test.js, cso-reader.test.js, cue-sheet.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, withTempHome, writeFile } = require('../helpers/fs.js');
const { buildFakeIso, serialToBootLine, buildFakeCso } = require('../helpers/fixtures.js');
const {
    readGameDirs, extractSerialFromImage, pcsx2GameId, findInstalledGames,
    resolvePcsx2Cover, ps2CoverUrl, ensurePcsx2Covers,
    pcsx2GameArgs,
} = require('../../lib/launchers/pcsx2-library.js');
const { coverPath } = require('../../lib/launchers/shared/cover-cache.js');
const pcsx2CoverPath = (id) => coverPath('pcsx2', id, 'jpg'); // the library's own cover store
const { scanRecentFor } = require('../../lib/launchers/emulator-sources/emulator-sources.js');

// A PS2 disc image: a SYSTEM.CNF (with the BOOT2 line) in the root only; `geometry` = buildFakeIso's sector options.
function buildPs2Iso({ cnfText, noMagic = false, noSystemCnf = false } = {}, geometry = {}) {
    return buildFakeIso(noSystemCnf ? {} : { 'SYSTEM.CNF': cnfText }, { noMagic, ...geometry });
}

function writeTempIso(buf) {
    return writeFile(tmpDir('gl-pcsx2-iso-'), 'game.iso', buf);
}

test('readGameDirs — only the folders that actually exist, deduped', () => {
    const configRoot = tmpDir('gl-pcsx2-cfg-');
    const romsDir = tmpDir('gl-pcsx2-roms-');
    fs.mkdirSync(path.join(configRoot, 'inis'), { recursive: true });
    fs.writeFileSync(path.join(configRoot, 'inis', 'PCSX2.ini'), [
        '[GameList]',
        `RecursivePaths = ${romsDir}`,
        `RecursivePaths = ${romsDir}`, // duplicate -> dedup
        'RecursivePaths = /does/not/exist/somewhere',
        '',
    ].join('\n'));
    assert.deepEqual(readGameDirs(configRoot), [romsDir]);
});

test('readGameDirs — the game folder\'s system folders (extraDirs) join the list, also without PCSX2.ini; missing ones dropped', () => {
    const sysDir = tmpDir('gl-pcsx2-sys-');
    assert.deepEqual(readGameDirs(tmpDir('gl-pcsx2-cfg-'), [sysDir, '/does/not/exist', sysDir]), [sysDir]);
});

test('readGameDirs — an empty list for a missing ini, does not throw', () => {
    const configRoot = tmpDir('gl-pcsx2-cfg-');
    assert.deepEqual(readGameDirs(configRoot), []);
});

test('extractSerialFromImage — the format seen on the machine (SYSTEM.CNF, no crypto)', () => {
    const p = writeTempIso(buildPs2Iso({ cnfText: serialToBootLine('SCUS-97472', { ps2: true }) }));
    assert.equal(extractSerialFromImage(p), 'SCUS-97472');
});

test('extractSerialFromImage — no CD001 magic -> null', () => {
    const p = writeTempIso(buildPs2Iso({ cnfText: serialToBootLine('SCUS-97472', { ps2: true }), noMagic: true }));
    assert.equal(extractSerialFromImage(p), null);
});

test('extractSerialFromImage — no SYSTEM.CNF entry in the root directory -> null', () => {
    const p = writeTempIso(buildPs2Iso({ noSystemCnf: true }));
    assert.equal(extractSerialFromImage(p), null);
});

test('extractSerialFromImage — SYSTEM.CNF is present, but no BOOT2 line -> null', () => {
    const p = writeTempIso(buildPs2Iso({ cnfText: 'VER = 1.00\r\n' }));
    assert.equal(extractSerialFromImage(p), null);
});

test('extractSerialFromImage — nonexistent file -> null, does not throw', () => {
    assert.equal(extractSerialFromImage('/does/not/exist/game.iso'), null);
});

test('pcsx2GameId — the serial if present; otherwise a stable path-hash substitute', () => {
    assert.equal(pcsx2GameId('SCUS-97472', '/roms/x.iso'), 'SCUS-97472');
    const id = pcsx2GameId(null, '/roms/no-serial.cue');
    assert.match(id, /^p:[0-9a-f]{16}$/);
    assert.equal(pcsx2GameId(null, '/roms/no-serial.cue'), id); // deterministic (same path)
});

test('findInstalledGames — walking the [GameList] folders: serial + playtime from every readable format, a .chd / broken cue file-name based', () => {
    const configRoot = tmpDir('gl-pcsx2-cfg-');
    const romsDir = tmpDir('gl-pcsx2-roms-');
    const fakeHome = tmpDir('gl-pcsx2-home-'); // no flatpak install -> GameIndex not found
    fs.mkdirSync(path.join(configRoot, 'inis'), { recursive: true });
    fs.writeFileSync(path.join(configRoot, 'inis', 'PCSX2.ini'), `[GameList]\nRecursivePaths = ${romsDir}\n`);
    fs.writeFileSync(path.join(configRoot, 'inis', 'playtime.dat'), 'ZZZZ-99999  120  1700000000\n');

    const boot = (serial) => ({ cnfText: serialToBootLine(serial, { ps2: true }) });
    fs.writeFileSync(path.join(romsDir, 'Game One.iso'), buildPs2Iso(boot('ZZZZ-99999')));
    fs.writeFileSync(path.join(romsDir, 'Game Two.cue'), 'FILE "Game Two.bin" BINARY\n'); // the bin is missing
    fs.writeFileSync(path.join(romsDir, 'readme.txt'), 'not a disc image'); // skipped
    // a CD-based PS2 game as cue + raw bin, the cue naming the bin wrongly (as real rips often do)
    fs.writeFileSync(path.join(romsDir, 'Cd Game.cue'), 'FILE "Image.bin" BINARY\n  TRACK 01 MODE2/2352\n');
    fs.writeFileSync(path.join(romsDir, 'Cd Game.bin'), buildPs2Iso(boot('SLUS-20001'), { rawSectors: true }));
    fs.writeFileSync(path.join(romsDir, 'Nero Game.nrg'), buildPs2Iso(boot('SLES-50002'), { lead: 150 * 2048 }));
    fs.writeFileSync(path.join(romsDir, 'Alcohol Game.mdf'), buildPs2Iso(boot('SCES-50003'), { sectorSize: 2448, dataOffset: 24 }));
    fs.writeFileSync(path.join(romsDir, 'Small Game.cso'), buildFakeCso(buildPs2Iso(boot('SLPM-60004'))));
    fs.writeFileSync(path.join(romsDir, 'Lz4 Game.zso'), buildFakeCso(buildPs2Iso(boot('SLPS-20005')), { magic: 'ZISO' }));
    fs.writeFileSync(path.join(romsDir, 'Hunk Game.chd'), Buffer.from('MComprHD')); // never read

    const games = findInstalledGames(configRoot, fakeHome);
    const names = games.map((g) => g.name).sort();
    assert.deepEqual(names, ['Alcohol Game', 'Cd Game', 'Game One', 'Game Two', 'Hunk Game', 'Lz4 Game', 'Nero Game', 'Small Game']);
    const serialOf = (name) => games.find((g) => g.name === name).serial;
    assert.deepEqual(['Cd Game', 'Nero Game', 'Alcohol Game', 'Small Game', 'Lz4 Game', 'Hunk Game'].map(serialOf),
        ['SLUS-20001', 'SLES-50002', 'SCES-50003', 'SLPM-60004', 'SLPS-20005', null]);

    const one = games.find((g) => g.name === 'Game One');
    assert.equal(one.serial, 'ZZZZ-99999');
    assert.equal(one.id, 'ZZZZ-99999');
    assert.equal(one.lastPlayedAt, 1700000000000);

    const two = games.find((g) => g.name === 'Game Two');
    assert.equal(two.serial, null);
    assert.equal(two.lastPlayedAt, null);
    assert.match(two.id, /^p:[0-9a-f]{16}$/);
});

test('findInstalledGames — empty list for an empty/missing [GameList]', () => {
    const configRoot = tmpDir('gl-pcsx2-cfg-');
    assert.deepEqual(findInstalledGames(configRoot, configRoot), []);
});

// "Recently played" = the descriptor's derived `recent` over the scanned rows' `playtime.dat` time (lib/launchers/emulator-sources/).
test('scanRecentFor(pcsx2) — descending by lastPlayedAt, cut to max, recentGames shape', () => {
    const configRoot = tmpDir('gl-pcsx2-cfg-');
    const romsDir = tmpDir('gl-pcsx2-roms-');
    const fakeHome = tmpDir('gl-pcsx2-home-');
    fs.mkdirSync(path.join(configRoot, 'inis'), { recursive: true });
    fs.writeFileSync(path.join(configRoot, 'inis', 'PCSX2.ini'), `[GameList]\nRecursivePaths = ${romsDir}\n`);
    fs.writeFileSync(path.join(configRoot, 'inis', 'playtime.dat'), [
        'AAAA-11111  10  1600000000',
        'BBBB-22222  20  1700000000',
    ].join('\n'));
    fs.writeFileSync(path.join(romsDir, 'Old.iso'), buildPs2Iso({ cnfText: serialToBootLine('AAAA-11111', { ps2: true }) }));
    fs.writeFileSync(path.join(romsDir, 'New.iso'), buildPs2Iso({ cnfText: serialToBootLine('BBBB-22222', { ps2: true }) }));
    fs.writeFileSync(path.join(romsDir, 'NeverPlayed.iso'), buildPs2Iso({ cnfText: serialToBootLine('CCCC-33333', { ps2: true }) }));

    const games = findInstalledGames(configRoot, fakeHome);
    const recent = scanRecentFor('pcsx2', games, 5);
    assert.deepEqual(recent.map((r) => r.key), ['pcsx2-game-BBBB-22222', 'pcsx2-game-AAAA-11111']);
    assert.equal(recent[0].kind, 'pcsx2');
    assert.deepEqual(recent[0].params, { path: path.join(romsDir, 'New.iso'), serial: 'BBBB-22222' });
    // Must be an ISO 8601 STRING, NOT the raw ms-epoch number — mergeRecentGameLists() in
    // lib/recent/usage.js calls Date.parse() on it (this was the production bug, see the
    // analogous duckstation-library.js fix).
    assert.equal(recent[0].lastLaunchedAt, new Date(1700000000000).toISOString());
    assert.equal(Number.isNaN(Date.parse(recent[0].lastLaunchedAt)), false);

    assert.equal(scanRecentFor('pcsx2', games, 1).length, 1);
});

test('ps2CoverUrl — serial -> xlenore/ps2-covers URL, segment-encoded', () => {
    assert.equal(
        ps2CoverUrl('SCUS-97472'),
        'https://raw.githubusercontent.com/xlenore/ps2-covers/main/covers/default/SCUS-97472.jpg',
    );
});

test('pcsx2CoverPath / resolvePcsx2Cover — returns only a file that actually exists on disk', () => {
    return withTempHome(() => {
        assert.equal(resolvePcsx2Cover('SCUS-97472'), null);
        const dest = pcsx2CoverPath('SCUS-97472');
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, 'jpeg-bytes');
        assert.equal(resolvePcsx2Cover('SCUS-97472'), dest);
        assert.equal(resolvePcsx2Cover(null), null);
    }, 'gl-pcsx2-home-');
});

test('ensurePcsx2Covers — downloads only the entry without a cover that carries a serial, cover in place', async () => {
    return withTempHome(async () => {
        const calls = [];
        const entries = [
            { name: 'Already has', cover: '/already/there.jpg', params: { serial: 'AAAA-00000' } },
            { name: 'Needs a cover', cover: null, params: { serial: 'SCUS-97472' } },
            { name: 'No serial', cover: null, params: {} },
        ];
        const download = async (url, dest) => { calls.push({ url, dest }); return true; };

        const n = await ensurePcsx2Covers(entries, { download });

        assert.equal(n, 1);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, ps2CoverUrl('SCUS-97472'));
        assert.equal(entries[1].cover, calls[0].dest);
        assert.equal(entries[2].cover, null);
    }, 'gl-pcsx2-home-');
});

test('ensurePcsx2Covers — a failed download does not set the cover, does not throw', async () => {
    return withTempHome(async () => {
        const entries = [{ name: 'X', cover: null, params: { serial: 'FFFF-00000' } }];
        const n = await ensurePcsx2Covers(entries, { download: async () => false });
        assert.equal(n, 0);
        assert.equal(entries[0].cover, null);
    }, 'gl-pcsx2-home-');
});

// The launch argument list (the descriptor's `launch.args`, lib/launchers/emulator-sources/).
test('pcsx2GameArgs — flatpak run PCSX2 <discPath>', () => {
    assert.deepEqual(pcsx2GameArgs('/roms/ps2/game.iso'), ['run', 'net.pcsx2.PCSX2', '/roms/ps2/game.iso']);
});

test('findInstalledGames — the "(Disc N)" images of one game in one folder are ONE row launching the last played disc', () => {
    const configRoot = tmpDir('gl-pcsx2-cfg-');
    const romsDir = tmpDir('gl-pcsx2-roms-');
    const fakeHome = tmpDir('gl-pcsx2-home-');
    fs.mkdirSync(path.join(configRoot, 'inis'), { recursive: true });
    fs.writeFileSync(path.join(configRoot, 'inis', 'PCSX2.ini'), `[GameList]\nRecursivePaths = ${romsDir}\n`);
    fs.writeFileSync(path.join(configRoot, 'inis', 'playtime.dat'), 'SLES-52001  60  1700000000\nSLES-52002  90  1700000500\n');
    const boot = (serial) => ({ cnfText: serialToBootLine(serial, { ps2: true }) });
    fs.writeFileSync(path.join(romsDir, 'Xeno II (Disc 1).iso'), buildPs2Iso(boot('SLES-52001')));
    fs.writeFileSync(path.join(romsDir, 'Xeno II (Disc 2).iso'), buildPs2Iso(boot('SLES-52002')));
    fs.writeFileSync(path.join(romsDir, 'Other Game.iso'), buildPs2Iso(boot('SLES-50100')));

    const games = findInstalledGames(configRoot, fakeHome);
    assert.deepEqual(games.map((g) => g.name), ['Other Game', 'Xeno II']);
    const xeno = games.find((g) => g.name === 'Xeno II');
    assert.equal(xeno.id, 'SLES-52001');
    assert.equal(xeno.serial, 'SLES-52001');
    assert.equal(xeno.discs, 2);
    assert.match(xeno.path, /Xeno II \(Disc 2\)\.iso$/); // disc 2 was played last
    assert.equal(xeno.lastPlayedAt, 1700000500000);
});
