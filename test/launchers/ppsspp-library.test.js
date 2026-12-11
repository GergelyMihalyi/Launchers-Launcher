'use strict';

// Test coverage of `lib/launchers/ppsspp-library.js`: the ini sources, the folder union, the game list. The disc readers + the disc id:
// test/launchers/ppsspp-disc.test.js; the shared fixtures in `test/helpers/fixtures.js`.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, withTempHome, writeFile } = require('../helpers/fs.js');
const { buildPspIso, buildFakeParamSfo, buildFakePbp } = require('../helpers/fixtures.js');
const {
    parsePinnedPaths, parseRecentFiles, parsePlayTime, readGameDirs,
    ppssppGameId, findInstalledGames,
    resolvePpssppCover, ensurePpssppCover,
    ppssppGameArgs,
} = require('../../lib/launchers/ppsspp-library.js');
const { scanRecentFor } = require('../../lib/launchers/emulator-sources/emulator-sources.js');
const { coverPath } = require('../../lib/launchers/shared/cover-cache.js');
const ppssppCoverPath = (id) => coverPath('ppsspp', id, 'png'); // the library's own cover store path

test('parsePinnedPaths — Path0/Path1 lines of [PinnedPaths], another section does not interfere', () => {
    const ini = [
        '[General]',
        'FirstRun = False',
        '',
        '[PinnedPaths]',
        'Path0 = /home/user/PSP-ROMs',
        'Path1 = /run/user/1000/doc/xyz/psp',
        '',
        '[Recent]',
        'MaxRecent = 60',
    ].join('\r\n');
    assert.deepEqual(parsePinnedPaths(ini), ['/home/user/PSP-ROMs', '/run/user/1000/doc/xyz/psp']);
});

test('parsePinnedPaths — no [PinnedPaths] section -> empty list', () => {
    assert.deepEqual(parsePinnedPaths('[General]\r\nFirstRun = False\r\n'), []);
});

test('parsePlayTime — <DISC_ID> = <seconds>,<unix s>', () => {
    const ini = '[Recent]\r\nMaxRecent = 60\r\n[PlayTime]\r\nULES00789 = 274,1789401775\r\n[Log]\r\nSYSTEMEnabled = True\r\n';
    const map = parsePlayTime(ini);
    assert.deepEqual(map.get('ULES00789'), { seconds: 274, lastPlayedAt: 1789401775000 });
});

test('readGameDirs — only the folders that actually exist, deduped', () => {
    const configRoot = tmpDir('gl-ppsspp-cfg-');
    const romsDir = tmpDir('gl-ppsspp-roms-');
    fs.mkdirSync(path.join(configRoot, 'PSP', 'SYSTEM'), { recursive: true });
    fs.writeFileSync(path.join(configRoot, 'PSP', 'SYSTEM', 'ppsspp.ini'), [
        '[PinnedPaths]',
        `Path0 = ${romsDir}`,
        `Path1 = ${romsDir}`, // dedup
        'Path2 = /does/not/exist/anywhere',
    ].join('\r\n'));
    assert.deepEqual(readGameDirs(configRoot), [romsDir]);
});

test('readGameDirs — the game folder\'s system folders (extraDirs) join the list, also without ppsspp.ini; missing ones dropped', () => {
    const sysDir = tmpDir('gl-ppsspp-sys-');
    assert.deepEqual(readGameDirs(tmpDir('gl-ppsspp-cfg-'), [sysDir, '/does/not/exist', sysDir]), [sysDir]);
});

test('readGameDirs — missing ppsspp.ini -> empty list, does not throw', () => {
    assert.deepEqual(readGameDirs(tmpDir('gl-ppsspp-empty-')), []);
});

test('parseRecentFiles — FileName0/1 lines of [Recent], another section does not interfere', () => {
    const ini = [
        '[Recent]',
        'MaxRecent = 60',
        'FileName0 = /run/flatpak/doc/p8Wcff0VbJfk4_qhLDMghg/psp/Loco Roco USA.cso',
        'FileName1 = /run/flatpak/doc/p8Wcff0VbJfk4_qhLDMghg/psp/Dragon Ball Z Shin Budokai 2.cso',
        '[Log]',
        'SYSTEMEnabled = True',
    ].join('\r\n');
    assert.deepEqual(parseRecentFiles(ini), [
        '/run/flatpak/doc/p8Wcff0VbJfk4_qhLDMghg/psp/Loco Roco USA.cso',
        '/run/flatpak/doc/p8Wcff0VbJfk4_qhLDMghg/psp/Dragon Ball Z Shin Budokai 2.cso',
    ]);
});

// Gotcha verified in production: the `[Recent]` entry stores the `/run/flatpak/doc/<token>/...`
// path seen INSIDE the flatpak sandbox, which does NOT exist from the launcher's (unsandboxed)
// process — it is reachable under the host-side FUSE mount `/run/user/<uid>/doc/<token>/...`
// (the same document-portal instance).
// The user's actual case: never pinned a folder in PPSSPP, only opened ROMs with the file
// picker — so the PARENT folder of the `[Recent]` entries is the SECOND source of
// `readGameDirs`, with portal path translation.
test('readGameDirs — the parent folder of [Recent] is a source too (portal path translated), no [PinnedPaths]', () => {
    const configRoot = tmpDir('gl-ppsspp-recentdir-cfg-');
    const romsDir = tmpDir('gl-ppsspp-recentdir-roms-');
    fs.mkdirSync(path.join(configRoot, 'PSP', 'SYSTEM'), { recursive: true });
    fs.writeFileSync(path.join(configRoot, 'PSP', 'SYSTEM', 'ppsspp.ini'), [
        '[Recent]',
        'MaxRecent = 60',
        `FileName0 = ${path.join(romsDir, 'game.cso')}`, // plain (non-portal) path
    ].join('\r\n'));
    assert.deepEqual(readGameDirs(configRoot), [romsDir]);
});

test('ppssppGameId — DISC_ID if present; otherwise a path-hash substitute', () => {
    assert.equal(ppssppGameId('ULES00789', '/x/game.iso'), 'ULES00789');
    const id = ppssppGameId(null, '/x/homebrew.pbp');
    assert.match(id, /^p:[0-9a-f]{16}$/);
});

test('findInstalledGames — pinned folder + built-in PSP/GAME scan, dedup, enriched with playtime', () => {
    const configRoot = tmpDir('gl-ppsspp-full-cfg-');
    fs.mkdirSync(path.join(configRoot, 'PSP', 'SYSTEM'), { recursive: true });
    fs.mkdirSync(path.join(configRoot, 'PSP', 'GAME', 'Homebrew Test'), { recursive: true });

    const romsDir = tmpDir('gl-ppsspp-full-roms-');
    const isoSfo = buildFakeParamSfo({ DISC_ID: 'ULES00789', TITLE: 'Dragon Ball Z Shin Budokai 2' });
    fs.writeFileSync(path.join(romsDir, 'dbz.iso'), buildPspIso({ paramSfo: isoSfo }));

    const pbpSfo = buildFakeParamSfo({ TITLE: 'Homebrew Test' }); // no DISC_ID -> path-hash id
    fs.writeFileSync(
        path.join(configRoot, 'PSP', 'GAME', 'Homebrew Test', 'EBOOT.PBP'),
        buildFakePbp({ paramSfo: pbpSfo }),
    );

    fs.writeFileSync(path.join(configRoot, 'PSP', 'SYSTEM', 'ppsspp.ini'), [
        '[PinnedPaths]',
        `Path0 = ${romsDir}`,
        '[PlayTime]',
        'ULES00789 = 274,1789401775',
    ].join('\r\n'));

    const games = findInstalledGames(configRoot);
    assert.equal(games.length, 2);
    const dbz = games.find((g) => g.id === 'ULES00789');
    assert.ok(dbz);
    assert.equal(dbz.name, 'Dragon Ball Z Shin Budokai 2');
    assert.equal(dbz.lastPlayedAt, 1789401775000);
    const homebrew = games.find((g) => g.name === 'Homebrew Test');
    assert.ok(homebrew);
    assert.match(homebrew.id, /^p:[0-9a-f]{16}$/);
    assert.equal(homebrew.lastPlayedAt, null); // no DISC_ID -> no playtime match
});

test('findInstalledGames — homebrew packages sharing mksfo\'s placeholder DISC_ID are separate rows; a PSN package keeps its id', () => {
    const configRoot = tmpDir('gl-ppsspp-hb-cfg-');
    const hb = { DISC_ID: 'UCJS10041', PSP_SYSTEM_VER: '1.00' }; // PSPSDK mksfo defaults, no DISC_TOTAL
    for (const title of ['Homebrew One', 'Homebrew Two']) {
        writeFile(path.join(configRoot, 'PSP', 'GAME', title), 'EBOOT.PBP', buildFakePbp({ paramSfo: buildFakeParamSfo({ ...hb, TITLE: title }) }));
    }
    writeFile(path.join(configRoot, 'PSP', 'GAME', 'PSN'), 'EBOOT.PBP',
        buildFakePbp({ paramSfo: buildFakeParamSfo({ DISC_ID: 'NPUH10117', DISC_TOTAL: 1, TITLE: 'PSN Game' }) }));
    writeFile(path.join(configRoot, 'PSP', 'SYSTEM'), 'ppsspp.ini', '[PlayTime]\r\nUCJS10041 = 10,1789401775\r\n');
    const games = findInstalledGames(configRoot);
    assert.deepEqual(games.map((g) => g.name), ['Homebrew One', 'Homebrew Two', 'PSN Game']);
    for (const g of games.slice(0, 2)) {
        assert.match(g.id, /^p:[0-9a-f]{16}$/);
        assert.equal(g.lastPlayedAt, null, 'not the playtime of a real game with the borrowed id');
    }
    assert.equal(games[2].id, 'NPUH10117');
});

test('findInstalledGames — no pinned folder, empty PSP/GAME -> empty list, does not throw', () => {
    const configRoot = tmpDir('gl-ppsspp-empty2-cfg-');
    fs.mkdirSync(path.join(configRoot, 'PSP', 'GAME'), { recursive: true });
    assert.deepEqual(findInstalledGames(configRoot), []);
});

// "Recently played" = the descriptor's derived `recent` over the scanned rows' `[PlayTime]` (lib/launchers/emulator-sources/).
test('scanRecentFor(ppsspp) — only the entries with lastPlayedAt, in descending order', () => {
    const configRoot = tmpDir('gl-ppsspp-recent-cfg-');
    fs.mkdirSync(path.join(configRoot, 'PSP', 'SYSTEM'), { recursive: true });
    const romsDir = tmpDir('gl-ppsspp-recent-roms-');
    const sfo1 = buildFakeParamSfo({ DISC_ID: 'ULES00789', TITLE: 'Game A' });
    const sfo2 = buildFakeParamSfo({ DISC_ID: 'ULUS10001', TITLE: 'Game B' });
    fs.writeFileSync(path.join(romsDir, 'a.iso'), buildPspIso({ paramSfo: sfo1 }));
    fs.writeFileSync(path.join(romsDir, 'b.iso'), buildPspIso({ paramSfo: sfo2 }));
    fs.writeFileSync(path.join(configRoot, 'PSP', 'SYSTEM', 'ppsspp.ini'), [
        '[PinnedPaths]',
        `Path0 = ${romsDir}`,
        '[PlayTime]',
        'ULES00789 = 100,1000',
        'ULUS10001 = 200,2000',
    ].join('\r\n'));
    const recent = scanRecentFor('ppsspp', findInstalledGames(configRoot), 3);
    assert.equal(recent.length, 2);
    assert.equal(recent[0].name, 'Game B'); // 2000 > 1000
    assert.equal(recent[0].kind, 'ppsspp');
    assert.equal(recent[0].key, 'ppsspp-game-ULUS10001');
    // Must be an ISO 8601 STRING, NOT the raw ms-epoch number — mergeRecentGameLists() in
    // lib/recent/usage.js calls Date.parse() on it (this was the production bug, see the
    // analogous duckstation-library.js fix).
    assert.equal(recent[0].lastLaunchedAt, new Date(2000 * 1000).toISOString());
    assert.equal(Number.isNaN(Date.parse(recent[0].lastLaunchedAt)), false);
});

test('resolvePpssppCover / ensurePpssppCover — self-healing disk cache, without network', () => {
    withTempHome(() => {
        assert.equal(resolvePpssppCover('ULES00789'), null);
        const dest = ensurePpssppCover('ULES00789', Buffer.from('png-bytes'));
        assert.equal(dest, ppssppCoverPath('ULES00789'));
        assert.ok(fs.existsSync(dest));
        assert.equal(resolvePpssppCover('ULES00789'), dest);
        // A second call does not overwrite (self-healing — writes only if not there yet).
        const again = ensurePpssppCover('ULES00789', Buffer.from('other-bytes'));
        assert.equal(again, dest);
        assert.equal(fs.readFileSync(dest, 'utf8'), 'png-bytes');
    }, 'gl-ppsspp-home-');
});

test('ensurePpssppCover — missing id or empty icon -> null', () => {
    assert.equal(ensurePpssppCover(null, Buffer.from('x')), null);
    assert.equal(ensurePpssppCover('X', null), null);
});

// The launch argument list (the descriptor's `launch.args`, lib/launchers/emulator-sources/).
test('ppssppGameArgs — flatpak run PPSSPP --fullscreen <discPath>', () => {
    assert.deepEqual(ppssppGameArgs('/roms/psp/game.iso'), [
        'run', 'org.ppsspp.PPSSPP', '--fullscreen', '/roms/psp/game.iso',
    ]);
});
