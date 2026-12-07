'use strict';

// lib/games/metadata/game-metadata.js (+ heroic-metadata.js) — offline metadata for the game details.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const { buildFakeRdb } = require('../../helpers/fixtures.js');
const { createGameMetadata, metadataOf } = require('../../../lib/games/metadata/game-metadata.js');

const LIB = JSON.stringify({
    library: [
        { app_name: 'a1', title: 'Brotato', developer: 'Blobfish Games', extra: { about: { description: 'A potato.\r\nMore lines.' }, storeUrl: 'https://store/x' } },
        { app_name: 'a2', title: 'Barony', developer: '', extra: { about: { description: 'Barony' } } }, // the description is just the title
        { app_name: 'a3', title: 'Long', developer: 'D', extra: { about: { description: 'x'.repeat(2000) } } },
        { title: 'without appname' },
    ],
});


const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
test('get — heroic: from the legendary file; steam: the hero (+ its logo) of the librarycache; missing / unknown kind → null', async () => {
    const heroic = tmpDir('gl-meta-heroic-');
    writeFile(heroic, 'store_cache/legendary_library.json', LIB);
    const steam = tmpDir('gl-meta-steam-');
    writeFile(steam, 'appcache/librarycache/620/library_hero.jpg', 'x');
    const meta = createGameMetadata({ defaultSteamRoot: () => steam, heroicConfigRoot: () => heroic });
    assert.equal((await meta.get('heroic', { appName: 'a1' })).developer, 'Blobfish Games');
    assert.equal(await meta.get('heroic', { appName: 'missing' }), null);
    assert.deepEqual(await meta.get('steam', { appid: '620' }), { hero: path.join(steam, 'appcache/librarycache/620/library_hero.jpg') });
    writeFile(steam, 'appcache/librarycache/620/abc/logo.png', 'x');
    assert.equal((await meta.get('steam', { appid: '620' })).logo, path.join(steam, 'appcache/librarycache/620/abc/logo.png'));
    // a logo without a hero is left out (it goes over the hero)
    writeFile(steam, 'appcache/librarycache/730/logo.png', 'x');
    assert.equal(await meta.get('steam', { appid: '730' }), null);
    assert.equal(await meta.get('steam', { appid: '730' }), null); // no hero image
    assert.equal(await meta.get('steam', { appid: '../x' }), null); // numeric appid only
    assert.equal(await meta.get('pcsx2', { path: '/x' }), null);
    const missing = createGameMetadata({ defaultSteamRoot: () => steam, heroicConfigRoot: () => '/no/such' });
    assert.equal(await missing.get('heroic', { appName: 'a1' }), null);
});

test('get — the legendary file is re-read by mtime', async () => {
    const heroic = tmpDir('gl-meta-reread-');
    const file = path.join(heroic, 'store_cache', 'legendary_library.json');
    writeFile(heroic, 'store_cache/legendary_library.json', LIB);
    const meta = createGameMetadata({ defaultSteamRoot: () => '/x', heroicConfigRoot: () => heroic });
    assert.equal((await meta.get('heroic', { appName: 'a1' })).developer, 'Blobfish Games');
    fs.writeFileSync(file, JSON.stringify({ library: [{ app_name: 'a1', title: 'T', developer: 'New developer' }] }));
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    assert.equal((await meta.get('heroic', { appName: 'a1' })).developer, 'New developer');
});

test('get — heroic: the landscape art_cover as `hero` when Heroic cached it (images-cache/sha256(url)), not otherwise', async () => {
    const crypto = require('node:crypto');
    const heroic = tmpDir('gl-meta-hero-');
    const url = 'https://cdn.example/wide.jpg';
    writeFile(heroic, 'store_cache/legendary_library.json', JSON.stringify({
        library: [{ app_name: 'w', title: 'Wide', developer: 'D', art_cover: url }, { app_name: 'n', title: 'N', art_cover: 'https://cdn.example/none.jpg' }],
    }));
    const digest = crypto.createHash('sha256').update(url).digest('hex');
    writeFile(heroic, `images-cache/${digest}`, 'img');
    const meta = createGameMetadata({ defaultSteamRoot: () => '/x', heroicConfigRoot: () => heroic });
    const w = await meta.get('heroic', { appName: 'w' });
    assert.equal(w.hero, path.join(heroic, 'images-cache', digest));
    assert.equal('artCover' in w, false);
    // Only an uncached art URL is no metadata at all (the URL itself never leaks out).
    assert.equal(await meta.get('heroic', { appName: 'n' }), null);
});

test('get — heroic GOG: the runner picks gog_library.json (`games` list)', async () => {
    const heroic = tmpDir('gl-meta-gog-');
    writeFile(heroic, 'store_cache/gog_library.json', JSON.stringify({ games: [{ app_name: 'g1', title: 'G', developer: 'CDPR' }] }));
    const meta = createGameMetadata({ defaultSteamRoot: () => '/x', heroicConfigRoot: () => heroic });
    assert.equal((await meta.get('heroic', { appName: 'g1', runner: 'gog' })).developer, 'CDPR');
    assert.equal(await meta.get('heroic', { appName: 'g1', runner: 'legendary' }), null);
});

test('get — retroarch: NO hero — an in-game snap is not a landscape cover (local or downloadable), the boxart stays', async () => {
    const ra = tmpDir('gl-meta-ra-');
    writeFile(ra, 'thumbnails/Nintendo - SNES/Named_Snaps/Super Metroid.png', 'png');
    const urls = [];
    const meta = createGameMetadata({
        defaultSteamRoot: () => '/x', heroicConfigRoot: () => '/x', retroarchConfigRoot: () => ra, allowNetwork: () => true,
        download: async (url) => { urls.push(url); return { ok: true }; },
    });
    assert.equal(await meta.get('retroarch', { system: 'Nintendo - SNES', path: '/m.sfc' }, 'Super Metroid'), null);
    assert.equal(await meta.get('retroarch', { system: 'Nintendo - SNES', path: '/z.sfc' }, 'Zelda: Link'), null);
    assert.deepEqual(urls, []);
});

test('get — retroarch: the content database\'s fields (by the playlist label), no snap; refreshed with the other emulators', async () => {
    const ra = tmpDir('gl-meta-ra-');
    const system = 'Nintendo - Super Nintendo Entertainment System';
    writeFile(ra, `playlists/${system}.lpl`, JSON.stringify({ items: [{ label: 'Super Metroid (USA)', crc32: 'D63ED5F8|crc' }] }));
    writeFile(ra, `database/rdb/${system}.rdb`, buildFakeRdb([
        { name: 'Super Metroid (USA)', genre: 'Action', developer: 'Nintendo R&D1', users: 1, releaseyear: 1994, crc: 'D63ED5F8' },
    ]));
    writeFile(ra, `thumbnails/${system}/Named_Snaps/Super Metroid (USA).png`, 'png');
    const meta = createGameMetadata({
        defaultSteamRoot: () => '/x', heroicConfigRoot: () => '/x', retroarchConfigRoot: () => ra, coversDir: tmpDir('gl-meta-covers-'),
    });
    await meta.refreshGameMetadata();
    assert.deepEqual(await meta.get('retroarch', { system, path: '/r/sm.sfc' }, 'Super Metroid (USA)'), {
        genres: ['Action'], developer: 'Nintendo R&D1', players: 1, year: 1994,
    });
    assert.equal(await meta.get('retroarch', { system, path: '/r/x.sfc' }, 'Not In The Playlist (USA)'), null);
});

test('metadataOf — the descriptors\' `metadata.<kind>` blocks by emulator id', () => {
    const sources = { a: { metadata: { gametdb: { db: 'x' } } }, b: { metadata: { nlib: { titleId: () => 'T' } } }, c: {} };
    assert.deepEqual(Object.keys(metadataOf(sources, 'gametdb')), ['a']);
    assert.deepEqual(Object.keys(metadataOf(sources, 'nlib')), ['b']);
    assert.deepEqual(metadataOf(undefined, 'gametdb'), {});
});

test('get — an emulator\'s provider comes from its descriptor (`metadata.nlib`): no descriptor → null, no branch per name', async () => {
    const covers = tmpDir('gl-meta-nlib-');
    const id = '0100000000010000';
    writeFile(covers, `ryujinx-meta/${id}.json`, JSON.stringify({ fetchedAt: Date.now(), data: { description: 'A plumber.', screens: [] } }));
    const withNlib = createGameMetadata({
        defaultSteamRoot: () => '/x', heroicConfigRoot: () => '/x', coversDir: covers,
        emulatorSources: { myswitch: { metadata: { nlib: { titleId: (p) => p.tid, rowTitleId: (r) => r.tid } } } },
    });
    assert.deepEqual(await withNlib.get('myswitch', { tid: id }), { description: 'A plumber.' });
    const without = createGameMetadata({ defaultSteamRoot: () => '/x', heroicConfigRoot: () => '/x', coversDir: covers });
    assert.equal(await without.get('myswitch', { tid: id }), null);
});

test('get — the descriptor\'s `screenshots(params, name)`: the emulator\'s own files, with or without other metadata; a throwing locator only drops them', async () => {
    const covers = tmpDir('gl-meta-shots-');
    const shots = tmpDir('gl-meta-shots-dir-');
    const id = '0100000000010000';
    writeFile(covers, `ryujinx-meta/${id}.json`, JSON.stringify({ fetchedAt: Date.now(), data: { description: 'A plumber.' } }));
    writeFile(shots, 'Odyssey_2026-12-04_10-00-00.png', 'png');
    writeFile(shots, 'Other_2026-12-04_10-00-00.png', 'png');
    const seen = [];
    const meta = createGameMetadata({
        defaultSteamRoot: () => '/x', heroicConfigRoot: () => '/x', coversDir: covers,
        emulatorSources: {
            myswitch: {
                metadata: { nlib: { titleId: (p) => p.tid, rowTitleId: (r) => r.tid } },
                screenshots: (p, name) => { seen.push([p.tid, name]); return [{ dir: shots, match: (n) => n.startsWith('Odyssey_') }]; },
            },
            myps2: { screenshots: async () => [{ dir: shots }] },
            broken: { screenshots: () => { throw new Error('boom'); } },
        },
    });
    const own = path.join(shots, 'Odyssey_2026-12-04_10-00-00.png');
    assert.deepEqual(await meta.get('myswitch', { tid: id }, 'Odyssey'), {
        description: 'A plumber.', screenshots: { count: 1, thumbs: [own], full: [own] },
    });
    assert.deepEqual(seen, [[id, 'Odyssey']]);
    assert.equal((await meta.get('myps2', { serial: 'S' })).screenshots.count, 2); // no `metadata` — the screenshots alone
    assert.equal(await meta.get('broken', {}), null);
});

test('get — retroarch: + the screenshots RetroArch took of the ROM (its `screenshot_directory`), nothing downloaded for them', async () => {
    const ra = tmpDir('gl-meta-ra-shots-');
    writeFile(ra, 'retroarch.cfg', `screenshot_directory = "${path.join(ra, 'screenshots')}"\n`);
    writeFile(ra, 'screenshots/Super Metroid (USA)-261204-101500.png', 'png');
    writeFile(ra, 'screenshots/Zelda (USA)-261204-101500.png', 'png');
    const urls = [];
    const meta = createGameMetadata({
        defaultSteamRoot: () => '/x', heroicConfigRoot: () => '/x', retroarchConfigRoot: () => ra, allowNetwork: () => false,
        download: async (url) => { urls.push(url); return false; },
    });
    const got = await meta.get('retroarch', { system: 'Nintendo - SNES', path: '/roms/snes/Super Metroid (USA).sfc' }, 'Super Metroid');
    const own = path.join(ra, 'screenshots', 'Super Metroid (USA)-261204-101500.png');
    assert.deepEqual(got, { screenshots: { count: 1, thumbs: [own], full: [own] } });
    assert.deepEqual(urls, []);
});

test('facts — the filter reads every provider\'s cache only: steam store copy, heroic layers, retroarch index, emulator by descriptor (+ ps gamedb, rdb by serial)', async () => {
    const covers = tmpDir('gl-meta-facts-');
    const heroic = tmpDir('gl-meta-facts-heroic-');
    writeFile(heroic, 'store_cache/gog_library.json', JSON.stringify({ games: [{ app_name: 'g1', title: 'G', extra: { genres: ['Puzzle'] } }] }));
    writeFile(covers, 'steam-store/620-english.json', JSON.stringify({ v: 2, fetchedAt: 1, data: { genreIds: [1], categories: [2] } }));
    const tid = '0100000000010000';
    writeFile(covers, `ryujinx-meta/${tid}.json`, JSON.stringify({ v: 2, fetchedAt: 1, data: { genres: ['Platformer'], players: 2 } }));
    const gamedb = writeFile(covers, 'gamedb.yaml', 'SLUS-00594:\n  name: "MGS"\n  metadata:\n    genre: "Action"\n    maxPlayers: 1\n');
    writeFile(covers, 'rdb-meta/myps2.json', JSON.stringify({ version: 1, rdbPath: '/x.rdb', rdbSig: '1:1', entries: { 'SLUS-20314': { players: 4 } } }));
    const downloads = [];
    let rdbJobs = 0;
    const meta = createGameMetadata({
        defaultSteamRoot: () => '/x', heroicConfigRoot: () => heroic, coversDir: covers, storeCacheDir: path.join(covers, 'steam-store'),
        allowNetwork: () => true, language: () => 'hu', download: async (url) => { downloads.push(url); return false; },
        runRdbSerialIndex: async () => { rdbJobs++; return {}; },
        emulatorSources: {
            myswitch: { metadata: { nlib: { titleId: (p) => p.tid, rowTitleId: (r) => r.tid } } },
            myrecomp: { metadata: { recomp: { entry: (r) => (r.recompId === 'boom' ? null.x : { facts: { genres: ['Racing'] } }), cachedImage: () => null, key: (p) => p.recompId } } },
            myduck: { metadata: { psGameDb: { file: () => gamedb, serial: (p) => p.serial, rowSerial: (r) => r.serial } } },
            myps2: { metadata: { rdb: { system: 'Sony - PlayStation 2', serial: (p) => p.serial, rowSerial: (r) => r.serial } } },
            plain: {},
        },
    });
    assert.deepEqual(await meta.facts.steam('620'), { genreIds: [1], categories: [2] }, 'the other language copy');
    assert.equal(await meta.facts.steam('../x'), null);
    assert.deepEqual(await meta.facts.heroic({ appName: 'g1', runner: 'gog' }), { genres: ['Puzzle'] });
    assert.equal(await meta.facts.retroarch('Nintendo - Nintendo Entertainment System'), null);
    assert.deepEqual(await meta.facts.emulator('myswitch', [{ tid }, { tid: 'bad' }]), [{ genres: ['Platformer'], players: 2 }, null]);
    assert.deepEqual(await meta.facts.emulator('myrecomp', [{ recompId: 'a' }, { recompId: 'boom' }]), [{ genres: ['Racing'] }, null]);
    assert.deepEqual(await meta.facts.emulator('myduck', [{ serial: 'SLUS-00594' }, { serial: 'X' }]), [{ genres: ['Action'], players: 1 }, null]);
    assert.deepEqual(await meta.facts.emulator('myps2', [{ serial: 'SLUS_203.14' }, { serial: 'SLUS-00001' }]), [{ players: 4 }, null]);
    assert.deepEqual(await meta.facts.emulator('plain', [{}, {}]), [null, null]);
    assert.deepEqual(downloads, [], 'never the network');
    assert.equal(rdbJobs, 0, 'never an index job');
});
