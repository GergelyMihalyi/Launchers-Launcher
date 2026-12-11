'use strict';

// lib/launchers/dolphin-library.js — Dolphin (GameCube/Wii) installed disc-image discovery.
// The per-format header readers have their own test: test/launchers/dolphin-disc.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tmpDir, withTempHome, mkdirp } = require('../helpers/fs.js');
const { buildDiscHeader, buildFakeWbfs, buildFakeWia } = require('../helpers/fixtures.js');
const { coverPath } = require('../../lib/launchers/shared/cover-cache.js');
const dolphinCoverPath = (id) => coverPath('dolphin', id, 'png'); // the library's own cover store path
const {
    parseIsoPaths, readGameDirs, dolphinGameId, findInstalledGames,
    dolphinNativeCoverPath, resolveDolphinCover, gametdbRegion, gametdbCoverUrl,
    ensureDolphinCovers,
    dolphinGameArgs,
    parseTimePlayed, readTimePlayed,
} = require('../../lib/launchers/dolphin-library.js');

test('parseIsoPaths — [General] ISOPath0/1 lines + RecursiveISOPaths, another section does not interfere', () => {
    const ini = [
        '[Analytics]',
        'ID = abc',
        '',
        '[General]',
        'ISOPath0 = /home/user/Wii-ROMs',
        'ISOPath1 = ',
        'ISOPaths = 1',
        'RecursiveISOPaths = True',
        'UseGameCovers = True',
        '',
        '[NetPlay]',
        'TraversalChoice = direct',
    ].join('\n');
    assert.deepEqual(parseIsoPaths(ini), { dirs: ['/home/user/Wii-ROMs'], recursive: true });
});

test('parseIsoPaths — missing [General] section / empty text -> empty list, recursive false', () => {
    assert.deepEqual(parseIsoPaths(''), { dirs: [], recursive: false });
    assert.deepEqual(parseIsoPaths('[NetPlay]\nTraversalChoice = direct'), { dirs: [], recursive: false });
});

test('readGameDirs — only the folders that actually exist, deduped; empty list for a missing/bad ini', () => {
    const root = tmpDir('gl-dolphin-cfg-');
    const romsDir = tmpDir('gl-dolphin-roms-');
    fs.writeFileSync(path.join(root, 'Dolphin.ini'), [
        '[General]',
        `ISOPath0 = ${romsDir}`,
        'ISOPath1 = /does/not/exist/somewhere',
        'RecursiveISOPaths = False',
    ].join('\n'));
    assert.deepEqual(readGameDirs(root), { dirs: [romsDir], recursive: false, extra: [] });

    const emptyRoot = tmpDir('gl-dolphin-cfg-');
    assert.deepEqual(readGameDirs(emptyRoot), { dirs: [], recursive: false, extra: [] });
});

test('readGameDirs — the game folder\'s system folders join the list as `extra` (walked recursively), also without Dolphin.ini', () => {
    const root = tmpDir('gl-dolphin-cfg-');
    const romsDir = tmpDir('gl-dolphin-roms-');
    const gcDir = tmpDir('gl-dolphin-gc-');
    fs.writeFileSync(path.join(root, 'Dolphin.ini'), `[General]\nISOPath0 = ${romsDir}\nRecursiveISOPaths = False\n`);
    assert.deepEqual(readGameDirs(root, [gcDir, '/does/not/exist', romsDir]),
        { dirs: [romsDir, gcDir], recursive: false, extra: [gcDir] });
    assert.deepEqual(readGameDirs(tmpDir('gl-dolphin-cfg-'), [gcDir]), { dirs: [gcDir], recursive: false, extra: [gcDir] });
});

test('dolphinGameId — the Game ID if present, otherwise a path-hash substitute', () => {
    assert.equal(dolphinGameId('SMNP77', '/roms/wii/x.wbfs'), 'SMNP77');
    assert.match(dolphinGameId(null, '/roms/wii/x.rvz'), /^p:[0-9a-f]{16}$/);
});

test('findInstalledGames — .wbfs/.iso/.rvz with the full title+ID, .wad / a broken .rvz only file-name based, sorted, dedup', () => {
    // Cover resolution calls `os.homedir()` (`dolphinCacheRoot()`) — a temp HOME is needed, otherwise
    // the test might read a GameTDB cache that really exists on the machine.
    return withTempHome(() => {
        const configRoot = tmpDir('gl-dolphin-cfg-');
        const romsDir = tmpDir('gl-dolphin-roms-');
        fs.writeFileSync(path.join(configRoot, 'Dolphin.ini'), [
            '[General]',
            `ISOPath0 = ${romsDir}`,
            'RecursiveISOPaths = False',
        ].join('\n'));

        fs.writeFileSync(path.join(romsDir, 'mario.wbfs'), buildFakeWbfs(buildDiscHeader({
            gameId: 'SMNP77', title: 'New Super Mario Bros: Arcadia',
        })));
        fs.writeFileSync(path.join(romsDir, 'zelda.iso'), buildDiscHeader({
            gameId: 'GZLE01', title: 'The Legend of Zelda', wii: false,
        }));
        fs.writeFileSync(path.join(romsDir, 'galaxy.rvz'), buildFakeWia(buildDiscHeader({
            gameId: 'SB4P01', title: 'SUPER MARIO GALAXY MORE',
        })));
        fs.writeFileSync(path.join(romsDir, 'Some Channel.wad'), Buffer.from('not parsed'));
        fs.writeFileSync(path.join(romsDir, 'Broken Dump.rvz'), Buffer.from('not a real rvz'));

        const games = findInstalledGames(configRoot);
        assert.equal(games.length, 5);
        const byId = Object.fromEntries(games.map((g) => [g.id, g]));
        assert.equal(byId.SMNP77.name, 'New Super Mario Bros: Arcadia');
        assert.equal(byId.SMNP77.cover, null); // no cover cache on the temp HOME
        assert.equal(byId.GZLE01.name, 'The Legend of Zelda');
        assert.equal(byId.SB4P01.name, 'SUPER MARIO GALAXY MORE');
        assert.equal(byId.SB4P01.gameId, 'SB4P01');
        const channel = games.find((g) => g.path.endsWith('.wad'));
        assert.equal(channel.name, 'Some Channel');
        assert.equal(channel.gameId, null);
        assert.match(channel.id, /^p:[0-9a-f]{16}$/);
        const broken = games.find((g) => g.path.endsWith('Broken Dump.rvz'));
        assert.equal(broken.name, 'Broken Dump');
        assert.equal(broken.gameId, null);
    }, 'gl-dolphin-home-');
});

test('findInstalledGames — empty/missing ISOPath -> empty list, never throws', () => {
    const configRoot = tmpDir('gl-dolphin-cfg-');
    assert.deepEqual(findInstalledGames(configRoot), []);
});

test('dolphinCoverPath / resolveDolphinCover — Dolphin\'s own cache with PRECEDENCE, the launcher\'s own cache second', () => {
    return withTempHome(() => {
        const cacheRoot = tmpDir('gl-dolphin-nativecache-');
        assert.equal(resolveDolphinCover(cacheRoot, 'SMNP77'), null);
        assert.equal(resolveDolphinCover(cacheRoot, null), null);

        // only the launcher's own cache exists
        const own = dolphinCoverPath('SMNP77');
        mkdirp(path.dirname(own));
        fs.writeFileSync(own, 'x');
        assert.equal(resolveDolphinCover(cacheRoot, 'SMNP77'), own);

        // Dolphin's own cache appears too -> it takes PRECEDENCE
        const native = dolphinNativeCoverPath(cacheRoot, 'SMNP77');
        mkdirp(path.dirname(native));
        fs.writeFileSync(native, 'y');
        assert.equal(resolveDolphinCover(cacheRoot, 'SMNP77'), native);
    }, 'gl-dolphin-home-');
});

test('gametdbRegion / gametdbCoverUrl — region folder by the 4th character of the Game ID (verified live on the machine: P->EN, E->US, J->JA)', () => {
    assert.equal(gametdbRegion('SMNP77'), 'EN'); // P
    assert.equal(gametdbRegion('RMCE01'), 'US'); // E
    assert.equal(gametdbRegion('RMCJ01'), 'JA'); // J
    assert.equal(gametdbRegion('XXXX01'), 'EN'); // unknown -> fallback
    assert.equal(gametdbCoverUrl('SMNP77'), 'https://art.gametdb.com/wii/cover/EN/SMNP77.png');
});

test('ensureDolphinCovers — downloads only the entry without a cover that carries a gameId, cover in place', async () => {
    return withTempHome(async () => {
        const entries = [
            { cover: null, params: { gameId: 'SMNP77' } },
            { cover: '/already/has/one.png', params: { gameId: 'GZLE01' } },
            { cover: null, params: {} }, // no gameId -> skipped
        ];
        const download = async (url, dest) => {
            assert.equal(url, 'https://art.gametdb.com/wii/cover/EN/SMNP77.png');
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, 'img');
            return true;
        };
        const n = await ensureDolphinCovers(entries, { download });
        assert.equal(n, 1);
        assert.equal(entries[0].cover, dolphinCoverPath('SMNP77'));
    }, 'gl-dolphin-home-');
});

test('ensureDolphinCovers — a failed download does not set the cover, does not throw', async () => {
    return withTempHome(async () => {
        const entries = [{ cover: null, params: { gameId: 'ZZZZ99' } }];
        const n = await ensureDolphinCovers(entries, { download: async () => false });
        assert.equal(n, 0);
        assert.equal(entries[0].cover, null);
    }, 'gl-dolphin-home-');
});

// The launch argument list (the descriptor's `launch.args`, lib/launchers/emulator-sources/).
test('dolphinGameArgs — flatpak run Dolphin -b -e <discPath> -C Dolphin.Display.Fullscreen=True', () => {
    assert.deepEqual(dolphinGameArgs('/roms/wii/game.wbfs'), [
        'run', 'org.DolphinEmu.dolphin-emu', '-b', '-e', '/roms/wii/game.wbfs',
        '-C', 'Dolphin.Display.Fullscreen=True',
    ]);
});

// Dolphin's own playtime (`TimePlayed.ini`, the shape found on the machine: hex milliseconds, Dolphin 2609b).
test('parseTimePlayed — [TimePlayed] hex/decimal milliseconds; another section, zero and broken lines are skipped', () => {
    const ini = [
        '[TimePlayed]',
        'SMNP77 = 0x0000000000016d23',
        'SB4P01 = 0x0000000000064394',
        'GALE01=12345',
        'ZERO01 = 0x0000000000000000',
        'BAD001 = abc',
        '[Other]',
        'GZLE01 = 0x10',
    ].join('\r\n');
    assert.deepEqual([...parseTimePlayed(ini)], [['SMNP77', 93475], ['SB4P01', 410516], ['GALE01', 12345]]);
    assert.equal(parseTimePlayed('').size, 0);
    assert.equal(parseTimePlayed(null).size, 0);
    assert.equal(parseTimePlayed('[TimePlayed]\nHUGE01 = 0xffffffffffffffff').size, 0, 'past the safe integer range');
});

test('readTimePlayed — the file in the config root; missing → empty Map', () => {
    const root = tmpDir('gl-dolphin-tp-');
    assert.equal(readTimePlayed(root).size, 0);
    fs.writeFileSync(path.join(root, 'TimePlayed.ini'), '[TimePlayed]\nSMNP77 = 0x0000000000016d23\n');
    assert.equal(readTimePlayed(root).get('SMNP77'), 93475);
});
