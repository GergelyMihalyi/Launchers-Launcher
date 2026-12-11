'use strict';

// lib/launchers/ryujinx-library.js — Ryujinx (Switch) ROM discovery.
// The sample files follow the structure of the "Switch Games" folder actually found on the machine
// (scene-release NFOs, own-dump title-id bracket, Update folders/files).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, withTempHome, mkdirp } = require('../helpers/fs.js');
const {
    readGameDirs, isLikelyUpdateOrDlc,
    ryujinxGameLabel, findInstalledGames, resolveRyujinxCover,
    nlibIconUrl, ensureRyujinxCovers,
    ryujinxGameArgs,
    parseTimespanMs, parseGameMetadata, readGameMetadata, readPlaytime, readKnownTitles, recentFromGames,
} = require('../../lib/launchers/ryujinx-library.js');
const { coverPath } = require('../../lib/launchers/shared/cover-cache.js');
const ryujinxCoverPath = (id) => coverPath('ryujinx', id, 'jpg'); // the library's own cover store

test('readGameDirs — deduped union of game_dirs + autoload_dirs, only existing folders', () => {
    const root = tmpDir('gl-ry-cfg-');
    const gamesDir = tmpDir('gl-ry-games-');
    fs.writeFileSync(path.join(root, 'Config.json'), JSON.stringify({
        game_dirs: [gamesDir, '/does/not/exist/somewhere'],
        autoload_dirs: [gamesDir, '/other/does/not/exist'],
    }));
    assert.deepEqual(readGameDirs(root), [gamesDir]);
});

test('readGameDirs — the game folder\'s system folders (extraDirs) join the list, also without Config.json; missing ones dropped', () => {
    const sysDir = tmpDir('gl-ryujinx-sys-');
    assert.deepEqual(readGameDirs(tmpDir('gl-ryujinx-cfg-'), [sysDir, '/does/not/exist', sysDir]), [sysDir]);
});

test('readGameDirs — an empty list for a missing/bad Config.json, does not throw', () => {
    const root = tmpDir('gl-ry-cfg-');
    assert.deepEqual(readGameDirs(root), []);
    fs.writeFileSync(path.join(root, 'Config.json'), 'not json');
    assert.deepEqual(readGameDirs(root), []);
});

test('isLikelyUpdateOrDlc — update/dlc/patch/upd substring match (without a separator too)', () => {
    assert.equal(isLikelyUpdateOrDlc('Metroid_Dread_Update_v2.0.0_NSW-VENOM'), true);
    assert.equal(isLikelyUpdateOrDlc('Super Mario Odyssey [UPD][0100000000010800][v196608].nsp'), true);
    assert.equal(isLikelyUpdateOrDlc('mariokart8deluxeupd17.nsp'), true); // "upd" without a separator
    assert.equal(isLikelyUpdateOrDlc('Super Mario Odyssey [0100000000010000][v0].nsp'), false);
    assert.equal(isLikelyUpdateOrDlc('mariokart8deluxe.nsp'), false);
});

test('ryujinxGameLabel — strips the extension/bracket/version tag/NSW scene tag', () => {
    assert.equal(
        ryujinxGameLabel('The Legend of Zelda Tears of the Kingdom [0100F2C0115B6000][v0].xci'),
        'The Legend of Zelda Tears of the Kingdom',
    );
    assert.equal(ryujinxGameLabel('Super_Mario_Bros_Wonder_NSW-LiGHTFORCE'), 'Super Mario Bros Wonder');
    assert.equal(ryujinxGameLabel('Metroid_Dread_NSW-VENOM'), 'Metroid Dread');
});

test('findInstalledGames — walks game_dirs, skips Update/DLC-suspect files, uses the NFO/bracket title id + the official title', () => {
    const configRoot = tmpDir('gl-ry-cfg-');
    const gamesDir = tmpDir('gl-ry-games-');
    fs.writeFileSync(path.join(configRoot, 'Config.json'), JSON.stringify({ game_dirs: [gamesDir] }));

    // 1. Scene release: folder name with a cryptic file name, title + title id in the NFO.
    const metroidDir = path.join(gamesDir, 'Metroid_Dread_NSW-VENOM');
    mkdirp(metroidDir);
    fs.writeFileSync(path.join(metroidDir, 'v-metroid_dread.xci'), 'x');
    fs.writeFileSync(path.join(metroidDir, 'v-metroid_dread.nfo'), [
        '  |       Title : Metroid Dread                                             |',
        '  |       Genre : Action          Title ID : 010093801237C000               |',
    ].join('\n'));

    // 2. Update folder next to metroid — skipped entirely.
    const metroidUpdateDir = path.join(gamesDir, 'Metroid_Dread_Update_v2.0.0_NSW-VENOM');
    mkdirp(metroidUpdateDir);
    fs.writeFileSync(path.join(metroidUpdateDir, 'v-metroid_dread_v262144.nsp'), 'x');

    // 3. Own dump, flat file in the root, with a bracket title id, no NFO.
    fs.writeFileSync(
        path.join(gamesDir, 'The Legend of Zelda Tears of the Kingdom [0100F2C0115B6000][v0].xci'), 'x',
    );

    // 4. An update file in the same folder marked "upd" without a separator — skipped.
    const mk8Dir = path.join(gamesDir, 'Mario Kart 8 Deluxe');
    mkdirp(mk8Dir);
    fs.writeFileSync(path.join(mk8Dir, 'mariokart8deluxe.nsp'), 'x');
    fs.writeFileSync(path.join(mk8Dir, 'mariokart8deluxeupd17.nsp'), 'x');

    // 5. No NFO, no bracket, no recognizable scene tag -> fallback name from the cleaned file name.
    const partyDir = path.join(gamesDir, 'Super Mario Party Jamboree');
    mkdirp(partyDir);
    fs.writeFileSync(path.join(partyDir, 'Super Mario Party Jamboree.xci'), 'x');

    // Not a ROM extension — skipped.
    fs.writeFileSync(path.join(gamesDir, 'olvasdel.txt'), 'x');

    const games = findInstalledGames(configRoot);
    const names = games.map((g) => g.name).sort();
    assert.deepEqual(names, [
        'Mario Kart 8 Deluxe', 'Metroid Dread', 'Super Mario Party Jamboree',
        'The Legend of Zelda Tears of the Kingdom',
    ].sort());

    const metroid = games.find((g) => g.name === 'Metroid Dread');
    assert.equal(metroid.titleId, '010093801237C000');
    assert.equal(metroid.id, '010093801237C000');

    const totk = games.find((g) => g.name === 'The Legend of Zelda Tears of the Kingdom');
    assert.equal(totk.titleId, '0100F2C0115B6000');

    const party = games.find((g) => g.name === 'Super Mario Party Jamboree');
    assert.equal(party.titleId, null);
    assert.match(party.id, /^p:[0-9a-f]{16}$/); // path-hash substitute, not a real title id
});

test('findInstalledGames — an ID-less ROM gets the ID of Ryujinx\'s own title for it; a ROM named only by its file gets Ryujinx\'s title', () => {
    const configRoot = tmpDir('gl-ry-cfg-');
    const gamesDir = tmpDir('gl-ry-games-');
    fs.writeFileSync(path.join(configRoot, 'Config.json'), JSON.stringify({ game_dirs: [gamesDir] }));
    const party = path.join(gamesDir, 'Super Mario Party Jamboree');
    mkdirp(party);
    fs.writeFileSync(path.join(party, 'Super Mario Party Jamboree.xci'), 'x');
    const totk = 'The Legend of Zelda Tears of the Kingdom [0100F2C0115B6000][v0].xci';
    fs.writeFileSync(path.join(gamesDir, totk), 'x');
    // a second copy under another name may not take an ID another ROM already holds
    fs.writeFileSync(path.join(gamesDir, 'The Legend of Zelda Tears of the Kingdom.xci'), 'x');
    writeMeta(configRoot, '0100965017338000', { title: 'Super Mario Party™ Jamboree', timespan_played: '00:00:00', last_played_utc: null });
    writeMeta(configRoot, '0100f2c0115b6000', { title: 'The Legend of Zelda: Tears of the Kingdom', timespan_played: '00:00:00' });

    const games = findInstalledGames(configRoot);
    const byPath = new Map(games.map((g) => [path.basename(g.path), g]));
    assert.equal(byPath.get('Super Mario Party Jamboree.xci').titleId, '0100965017338000');
    assert.equal(byPath.get('Super Mario Party Jamboree.xci').id, '0100965017338000');
    assert.equal(byPath.get('Super Mario Party Jamboree.xci').name, 'Super Mario Party Jamboree');
    assert.equal(byPath.get(totk).name, 'The Legend of Zelda: Tears of the Kingdom');
    assert.equal(byPath.get('The Legend of Zelda Tears of the Kingdom.xci').titleId, null);
});

test('findInstalledGames — a subfolder of several games (flattened releases): each ROM only takes the NFO named like it', () => {
    const configRoot = tmpDir('gl-ry-cfg-');
    const gamesDir = tmpDir('gl-ry-games-');
    fs.writeFileSync(path.join(configRoot, 'Config.json'), JSON.stringify({ game_dirs: [gamesDir] }));
    const flat = path.join(gamesDir, 'switch');
    mkdirp(flat);
    const rel = [['lfc-aqmxa', 'Super Mario Bros. Wonder', '010015100B514000'], ['v-metroid_dread', 'Metroid Dread', '010093801237C000']];
    for (const [stem, title, id] of rel) {
        fs.writeFileSync(path.join(flat, `${stem}.xci`), 'x');
        fs.writeFileSync(path.join(flat, `${stem}.nfo`), `Title : ${title}\nTitle ID : ${id}\n`);
    }
    fs.writeFileSync(path.join(flat, 'Pikmin 4.xci'), 'x'); // no NFO of its own
    const games = findInstalledGames(configRoot);
    const byFile = new Map(games.map((g) => [path.basename(g.path), g]));
    assert.equal(games.length, 3);
    assert.equal(byFile.get('lfc-aqmxa.xci').titleId, '010015100B514000');
    assert.equal(byFile.get('lfc-aqmxa.xci').name, 'Super Mario Bros. Wonder');
    assert.equal(byFile.get('v-metroid_dread.xci').titleId, '010093801237C000');
    assert.equal(byFile.get('Pikmin 4.xci').titleId, null, 'not another game\'s NFO');
    assert.equal(byFile.get('Pikmin 4.xci').name, 'Pikmin 4', 'named by its file, not the shared folder');
});

test('findInstalledGames — an empty list for empty/missing game_dirs', () => {
    const configRoot = tmpDir('gl-ry-cfg-');
    assert.deepEqual(findInstalledGames(configRoot), []);
});

test('ryujinxCoverPath / resolveRyujinxCover — returns only a file that actually exists on disk', () => {
    return withTempHome(() => {
        assert.equal(resolveRyujinxCover('010093801237C000'), null);
        const dest = ryujinxCoverPath('010093801237C000');
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, 'jpeg-bytes');
        assert.equal(resolveRyujinxCover('010093801237C000'), dest);
        assert.equal(resolveRyujinxCover(null), null);
    }, 'gl-ry-home-');
});

test('nlibIconUrl — title ID -> api.nlib.cc icon URL', () => {
    assert.equal(nlibIconUrl('010093801237C000'), 'https://api.nlib.cc/nx/010093801237C000/icon/256');
    assert.equal(nlibIconUrl('010093801237C000', 512), 'https://api.nlib.cc/nx/010093801237C000/icon/512');
});

test('ensureRyujinxCovers — downloads only the entry without a cover that carries a titleId, cover in place', async () => {
    return withTempHome(async () => {
        const calls = [];
        const entries = [
            { name: 'Already has', cover: '/already/there.jpg', params: { titleId: 'AAAA000000000000' } },
            { name: 'Needs a cover', cover: null, params: { titleId: '010093801237C000' } },
            { name: 'No title id', cover: null, params: {} },
        ];
        const download = async (url, dest) => { calls.push({ url, dest }); return true; };

        const n = await ensureRyujinxCovers(entries, { download });

        assert.equal(n, 1);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, 'https://api.nlib.cc/nx/010093801237C000/icon/256');
        assert.equal(entries[1].cover, calls[0].dest);
        assert.equal(entries[2].cover, null);
    }, 'gl-ry-home-');
});

test('ensureRyujinxCovers — a failed download does not set the cover, does not throw', async () => {
    return withTempHome(async () => {
        const entries = [{ name: 'X', cover: null, params: { titleId: 'FFFF000000000000' } }];
        const n = await ensureRyujinxCovers(entries, { download: async () => false });
        assert.equal(n, 0);
        assert.equal(entries[0].cover, null);
    }, 'gl-ry-home-');
});

// The launch argument list (the descriptor's `launch.args`, lib/launchers/emulator-sources/).
test('ryujinxGameArgs — flatpak run Ryujinx <romPath>', () => {
    assert.deepEqual(ryujinxGameArgs('/roms/switch/game.xci'), [
        'run', 'io.github.ryubing.Ryujinx', '/roms/switch/game.xci',
    ]);
});

// --- Ryujinx's own play bookkeeping (`games/<title id>/gui/metadata.json`, the shape found on the machine, Ryubing 1.3.3) ---

test('parseTimespanMs — the .NET TimeSpan "c" form, with days and 7-digit fractions; anything else → 0', () => {
    assert.equal(parseTimespanMs('04:03:18.6603685'), ((4 * 60 + 3) * 60 + 18) * 1000 + 660);
    assert.equal(parseTimespanMs('00:00:32'), 32000);
    assert.equal(parseTimespanMs('1.02:03:04.5'), (((24 + 2) * 60 + 3) * 60 + 4) * 1000 + 500);
    for (const bad of ['', null, undefined, 'abc', '12:00', '-00:01:00']) assert.equal(parseTimespanMs(bad), 0, String(bad));
});

test('parseGameMetadata — playtime + last start; never played / broken → null', () => {
    assert.deepEqual(parseGameMetadata(JSON.stringify({
        title: 'TotK', favorite: false, timespan_played: '00:14:26.9259259', last_played_utc: '2026-12-02T19:12:15.3063147Z',
    })), { playtimeMs: 866925, lastPlayedAt: Date.parse('2026-12-02T19:12:15.306Z') });
    assert.equal(parseGameMetadata(JSON.stringify({ title: 'X', timespan_played: '00:00:00', last_played_utc: null })), null);
    assert.deepEqual(parseGameMetadata(JSON.stringify({ timespan_played: '00:00:00', last_played_utc: '2026-02-21T11:46:32Z' })),
        { playtimeMs: 0, lastPlayedAt: Date.parse('2026-02-21T11:46:32Z') });
    assert.equal(parseGameMetadata('{ broken'), null);
    assert.equal(parseGameMetadata('null'), null);
});

function writeMeta(root, titleId, meta) {
    const dir = path.join(root, 'games', titleId, 'gui');
    mkdirp(dir);
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(meta));
}

test('readPlaytime / readGameMetadata — the lowercase folders, keyed by the UPPERCASE title id; missing → empty / null', () => {
    const root = tmpDir('gl-ry-meta-');
    writeMeta(root, '0100f2c0115b6000', { timespan_played: '04:03:18', last_played_utc: '2026-12-03T21:11:06.799348Z' });
    writeMeta(root, '0100000000010000', { timespan_played: '00:00:00', last_played_utc: null });
    mkdirp(path.join(root, 'games', 'not-a-title-id', 'gui'));
    const map = readPlaytime(root);
    assert.deepEqual([...map.keys()], ['0100F2C0115B6000']);
    assert.equal(map.get('0100F2C0115B6000').playtimeMs, 14598000);
    assert.deepEqual(readGameMetadata(root, '0100F2C0115B6000'), map.get('0100F2C0115B6000'));
    assert.equal(readGameMetadata(root, '0100000000010000'), null);
    assert.equal(readGameMetadata(root, null), null);
    assert.equal(readGameMetadata(root, 'p:abc'), null);
    assert.equal(readGameMetadata(root, '../../etc/passwd'), null);
    assert.equal(readPlaytime(path.join(root, 'nope')).size, 0);
});

test('readKnownTitles — every listed game\'s title by UPPERCASE title id, ®/™ dropped; no title / broken / no folder → left out', () => {
    const root = tmpDir('gl-ry-meta-');
    writeMeta(root, '0100317013770000', { title: 'Mario + Rabbids® Sparks of Hope', timespan_played: '00:00:00' });
    writeMeta(root, '0100000000010000', { timespan_played: '00:00:00' });
    mkdirp(path.join(root, 'games', '01009bf0072d4000', 'gui'));
    fs.writeFileSync(path.join(root, 'games', '01009bf0072d4000', 'gui', 'metadata.json'), '{ broken');
    writeMeta(root, 'not-a-title-id', { title: 'X' });
    assert.deepEqual([...readKnownTitles(root)], [['0100317013770000', 'Mario + Rabbids Sparks of Hope']]);
    assert.equal(readKnownTitles(path.join(root, 'nope')).size, 0);
});

test('recentFromGames — the scanned rows with a last start, newest first, launch params of the row; a `p:` row never', () => {
    const rows = [
        { id: '0100F2C0115B6000', name: 'TotK', path: '/r/totk.xci', titleId: '0100F2C0115B6000', cover: '/c/totk.jpg' },
        { id: '01008CF01BAAC000', name: 'EoW', path: '/r/eow.xci', titleId: '01008CF01BAAC000', cover: null },
        { id: 'p:0e4d97d5a4720540', name: 'Unknown', path: '/r/x.xci', titleId: null, cover: null },
        { id: '0100152000022000', name: 'MK8', path: '/r/mk8.xci', titleId: '0100152000022000', cover: null },
    ];
    const playtime = new Map([
        ['0100F2C0115B6000', { playtimeMs: 1, lastPlayedAt: Date.parse('2026-12-03T21:11:06Z') }],
        ['01008CF01BAAC000', { playtimeMs: 1, lastPlayedAt: Date.parse('2026-12-02T19:12:15Z') }],
        ['0100152000022000', { playtimeMs: 5, lastPlayedAt: null }],
        ['01007EF00011E000', { playtimeMs: 1, lastPlayedAt: Date.parse('2026-12-04T00:00:00Z') }], // not scanned → no path → out
    ]);
    const out = withTempHome(() => recentFromGames(rows, playtime, 3), 'gl-ry-home-');
    assert.deepEqual(out.map((e) => [e.key, e.lastLaunchedAt]), [
        ['ryujinx-game-0100F2C0115B6000', '2026-12-03T21:11:06.000Z'],
        ['ryujinx-game-01008CF01BAAC000', '2026-12-02T19:12:15.000Z'],
    ]);
    assert.deepEqual(out[0].params, { path: '/r/totk.xci', titleId: '0100F2C0115B6000' });
    assert.equal(out[0].kind, 'ryujinx');
    assert.equal(out[0].cover, '/c/totk.jpg');
});
