'use strict';

// lib/launchers/recomplauncher-library.js — RecompLauncher's installed recomps from its own data folder. The fixtures follow the shapes of
// its source (src-tauri/src/library.rs `Library`/`Installed`, games.rs `Played`, catalog.rs `art_url`, media.rs `cache_file`).

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const path = require('path');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const rl = require('../../lib/launchers/recomplauncher-library.js');

const imgName = (url) => crypto.createHash('sha256').update(url).digest('hex').slice(0, 32);
const ZELDA_COVER = 'https://recompstore.com/media/pc-zelda64recomp-cover.jpg';
const GOW1_COVER = 'https://recompstore.com/media/gow1-cover.jpg';

function fixtureRoot({ library, catalog } = {}) {
    const root = tmpDir('recomplauncher-');
    writeFile(root, 'library.json', JSON.stringify(library || {
        format: 4,
        installed: {
            zelda64recomp: {
                id: 'zelda64recomp', name: 'Zelda 64: Recompiled', tag: 'v1.2.2', path: '/home/u/Games/Recomp Library/zelda64recomp',
                played_secs: 3600, last_played: 1764700000,
            },
            sonic: { id: 'sonic', name: 'Sonic Unleashed Recompiled', tag: 'v1', path: '/g/sonic', cover_file: 'sonic-cover.png' },
            cogbox: {
                id: 'cogbox', name: 'Cogbox', tag: 'v2', path: '/g/cogbox',
                games: { gow1: { played_secs: 120, last_played: 1764800000 } },
            },
            '../evil': { id: '../evil', name: 'x', tag: 'v', path: '/x' },
        },
        settings: { library_dir: '/home/u/Games/Recomp Library' },
    }));
    writeFile(root, 'cache/pc-catalog.json', JSON.stringify(catalog || {
        catalogVersion: 3,
        apps: [
            { id: 'zelda64recomp', name: 'Zelda 64: Recompiled', cover: ZELDA_COVER, developer_avatar: 'https://x/avatar.png' },
            {
                id: 'cogbox', name: 'Cogbox', cover: 'https://x/cogbox.jpg',
                games: [{ id: 'gow1', name: 'God of War', cover: GOW1_COVER }, { id: 'gow2', name: 'God of War II' }],
            },
        ],
    }));
    writeFile(root, `cache/img/${imgName(ZELDA_COVER)}`, 'jpeg-bytes');
    writeFile(root, `cache/img/${imgName(GOW1_COVER)}`, 'jpeg-bytes');
    writeFile(root, 'covers/sonic-cover.png', 'png-bytes');
    return root;
}

test('findInstalledGames — one row per recomp, one per game of a multi-game recomp; bad ids skipped; sorted by name', () => {
    const root = fixtureRoot();
    const rows = rl.findInstalledGames(root);
    assert.deepEqual(rows.map((r) => r.recompId), ['cogbox--gow1', 'cogbox--gow2', 'sonic', 'zelda64recomp']);
    const zelda = rows.find((r) => r.recompId === 'zelda64recomp');
    assert.deepEqual(zelda, {
        path: '/home/u/Games/Recomp Library/zelda64recomp', id: 'zelda64recomp', recompId: 'zelda64recomp',
        name: 'Zelda 64: Recompiled', cover: path.join(root, 'cache', 'img', imgName(ZELDA_COVER)),
        lastPlayedAt: 1764700000 * 1000, playtimeMs: 3600 * 1000,
    });
    const gow1 = rows.find((r) => r.recompId === 'cogbox--gow1');
    assert.equal(gow1.name, 'God of War');
    assert.equal(gow1.playtimeMs, 120 * 1000);
    assert.equal(gow1.cover, path.join(root, 'cache', 'img', imgName(GOW1_COVER)));
    // never played, its picture not cached yet → no cover (no download)
    const gow2 = rows.find((r) => r.recompId === 'cogbox--gow2');
    assert.deepEqual([gow2.lastPlayedAt, gow2.playtimeMs, gow2.cover], [null, 0, null]);
    // the player's own cover (Customize), relative to its covers folder
    assert.equal(rows.find((r) => r.recompId === 'sonic').cover, path.join(root, 'covers', 'sonic-cover.png'));
});

test('findInstalledGames — no / broken library.json or catalog: empty list or names from library.json, never throws', () => {
    assert.deepEqual(rl.findInstalledGames(tmpDir('recomplauncher-empty-')), []);
    const root = tmpDir('recomplauncher-broken-');
    writeFile(root, 'library.json', '{cut short');
    assert.deepEqual(rl.findInstalledGames(root), []);
    const noCat = tmpDir('recomplauncher-nocat-');
    writeFile(noCat, 'library.json', JSON.stringify({ installed: { a1: { id: 'a1', name: '', tag: 'v', path: '/a' } } }));
    assert.deepEqual(rl.findInstalledGames(noCat).map((r) => [r.recompId, r.name, r.cover]), [['a1', 'a1', null]]);
});

test('catalogCoverUrl — project cover first, then the game cover, never the developer avatar', () => {
    assert.equal(rl.catalogCoverUrl({ cover: '/g.jpg', project_cover: '/p.jpg' }), '/p.jpg');
    assert.equal(rl.catalogCoverUrl({ cover: '/g.jpg', project_cover: '' }), '/g.jpg');
    assert.equal(rl.catalogCoverUrl({ cover: '/a.png', developer_avatar: '/a.png' }), '');
    assert.equal(rl.catalogCoverUrl(null), '');
});

test('findRecentlyPlayed — by its own last_played, ISO lastLaunchedAt, recompId params', () => {
    const root = fixtureRoot();
    const recent = rl.findRecentlyPlayed(root, 3);
    assert.deepEqual(recent.map((r) => r.key), ['recomplauncher-game-cogbox--gow1', 'recomplauncher-game-zelda64recomp']);
    assert.equal(recent[0].kind, 'recomplauncher');
    assert.deepEqual(recent[0].params, { recompId: 'cogbox--gow1' });
    assert.equal(recent[1].lastLaunchedAt, new Date(1764700000 * 1000).toISOString());
    assert.deepEqual(rl.readPlaytime(root, 'zelda64recomp'), { playtimeMs: 3600 * 1000, lastPlayedAt: 1764700000 * 1000 });
    assert.equal(rl.readPlaytime(root, 'cogbox--gow2'), null);
});

test('isRecompId / recomplauncherGameArgs — a plain id only, flatpak-shaped --bigpicture --play', () => {
    for (const ok of ['zelda64recomp', 'cogbox--gow2', 'local-x_1']) assert.ok(rl.isRecompId(ok), ok);
    for (const bad of ['', '--quit', '../x', 'a b', 'a.exe', null, 'x'.repeat(121)]) assert.ok(!rl.isRecompId(bad), String(bad));
    assert.deepEqual(rl.recomplauncherGameArgs('zelda64recomp'),
        ['run', rl.RECOMPLAUNCHER_FLATPAK_ID, '--bigpicture', '--play', 'zelda64recomp']);
});

test('catalogEntryFor — whole recomp or one game of a series; facts, hero, logo; unknown / bad id → null', () => {
    const root = fixtureRoot({
        catalog: {
            apps: [
                {
                    id: 'heylisten', name: 'HeyListen', cover: 'https://x/hl-cover.jpg', hero: 'https://x/hl-hero.jpg', author: 'Sacrappy',
                    logo: 'https://x/hl-logo.png', project_logo: 'http://insecure/logo.png',
                    blurb: 'A native port.', description: '', about: { genres: ['Adventure', 7], released: '1998-11-21', summary: 'Link.' },
                },
                {
                    id: 'cogbox', name: 'Cogbox', cover: 'https://x/c.jpg', hero: 'https://x/c-hero.jpg', author: 'Cog', blurb: 'Series.',
                    logo: 'https://x/c-logo.png',
                    games: [
                        { id: 'gow1', name: 'God of War', about: { genres: ['Action'], released: '2005-03-22' } }, { id: 'gow2', name: 'II' },
                        { id: 'gow3', name: 'III', hero: 'https://x/g3-hero.jpg' },
                    ],
                },
            ],
        },
    });
    assert.deepEqual(rl.catalogEntryFor(root, 'heylisten'), {
        name: 'HeyListen', cover: 'https://x/hl-cover.jpg', hero: 'https://x/hl-hero.jpg', logo: 'https://x/hl-logo.png',
        facts: {
            author: 'Sacrappy', blurb: 'A native port.', description: '', summary: 'Link.', developer: '', released: '1998-11-21',
            genres: ['Adventure'],
        },
    });
    const gow1 = rl.catalogEntryFor(root, 'cogbox--gow1');
    assert.deepEqual([gow1.name, gow1.cover, gow1.hero, gow1.logo, gow1.facts.genres, gow1.facts.author, gow1.facts.blurb],
        ['God of War', 'https://x/c.jpg', 'https://x/c-hero.jpg', 'https://x/c-logo.png', ['Action'], 'Cog', 'Series.']);
    // its own hero without its own logo: no series logo over another picture
    assert.deepEqual([rl.catalogEntryFor(root, 'cogbox--gow3').hero, rl.catalogEntryFor(root, 'cogbox--gow3').logo], ['https://x/g3-hero.jpg', '']);
    // a game without its own `about` → the recomp's facts
    assert.equal(rl.catalogEntryFor(root, 'cogbox--gow2').facts.blurb, 'Series.');
    for (const bad of ['nope', 'cogbox--nope', '../x', null]) assert.equal(rl.catalogEntryFor(root, bad), null, String(bad));
});

test('imageExt — the address extension, jpg otherwise', () => {
    assert.equal(rl.imageExt('https://x/a.PNG'), 'png');
    assert.equal(rl.imageExt('https://x/a.jpeg?v=2'), 'jpg');
    assert.equal(rl.imageExt('https://x/a.webp'), 'webp');
    assert.equal(rl.imageExt('https://x/a'), 'jpg');
});

test('ensureRecomplauncherCovers — downloads the catalog cover of an uncached game into our cache; the row then uses it', async () => {
    const { withTempHome } = require('../helpers/fs.js');
    await withTempHome(async () => {
        const root = fixtureRoot({
            library: { installed: { heylisten: { id: 'heylisten', name: 'HeyListen', path: '/g/hl' }, other: { id: 'other', name: 'O' } } },
            catalog: { apps: [{ id: 'heylisten', name: 'HeyListen', cover: 'https://x/hl-cover.png' }, { id: 'other', cover: 'http://x/o.jpg' }] },
        });
        assert.equal(rl.findInstalledGames(root)[0].cover, null);
        const urls = [];
        const download = async (url, dest) => {
            urls.push(url);
            writeFile(path.dirname(dest), path.basename(dest), 'png-bytes');
            return true;
        };
        const entries = ['heylisten', 'other', 'missing'].map((recompId) => ({ cover: null, params: { recompId } }));
        assert.equal(await rl.ensureRecomplauncherCovers(entries, { download, root }), 1);
        // https only — an `http:` address is never fetched
        assert.deepEqual(urls, ['https://x/hl-cover.png']);
        assert.match(entries[0].cover, /covers\/recomplauncher\/heylisten\.png$/);
        assert.deepEqual([entries[1].cover, entries[2].cover], [null, null]);
        assert.equal(rl.resolveRecompCover(root, 'heylisten'), entries[0].cover);
        assert.equal(rl.findInstalledGames(root).find((r) => r.recompId === 'heylisten').cover, entries[0].cover);
    });
});

test('profileSaves / readCatalogIndex saves — a recomplauncher.json\'s saves + its games\', the catalog\'s own + its copy of the file', () => {
    assert.deepEqual(rl.profileSaves({ saves: [' {local}/A/saves ', '', 3], games: [{ saves: ['{install}/G1/user'] }, null, { id: 'x' }] }),
        ['{local}/A/saves', '{install}/G1/user']);
    for (const bad of [null, 'x', [], { saves: 'not-a-list' }]) assert.deepEqual(rl.profileSaves(bad), [], JSON.stringify(bad));
    const root = fixtureRoot({
        catalog: {
            apps: [
                { id: 'athelas', name: 'Athelas', saves: ['{data}/saves'], launcher: { saves: ['{install}/user'], games: [{ saves: ['{install}/X/E'] }] } },
                { id: 'plain', name: 'Plain' },
            ],
        },
    });
    const index = rl.readCatalogIndex(root);
    assert.deepEqual(index.get('athelas').saves, ['{data}/saves', '{install}/user', '{install}/X/E']);
    assert.deepEqual(index.get('plain').saves, []);
});
