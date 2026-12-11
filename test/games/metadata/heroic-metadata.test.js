'use strict';

// lib/games/metadata/heroic-metadata.js — the Heroic details metadata from its three offline layers: the store library file, the store
// tool's own library (nile) and Heroic's GOG gamesdb cache. Shapes follow the real files of the test machine (2026-12-05).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const {
    createHeroicMetadata, parseHeroicStoreMeta, parseNileLibrary, parseGamesDbCache,
} = require('../../../lib/games/metadata/heroic-metadata.js');

const LIB = JSON.stringify({
    library: [
        { app_name: 'a1', title: 'Brotato', developer: 'Blobfish Games', extra: { about: { description: 'A potato.\r\nMore lines.' }, storeUrl: 'https://store/x' } },
        { app_name: 'a2', title: 'Barony', developer: '', extra: { about: { description: 'Barony' } } }, // the description is just the title
        { app_name: 'a3', title: 'Long', developer: 'D', extra: { about: { description: 'x'.repeat(2000) } } },
        { title: 'without appname' },
    ],
});

test('parseHeroicStoreMeta — developer/description/store; a title-repeating description and an empty entry are dropped; the long one is truncated', () => {
    const map = parseHeroicStoreMeta(LIB);
    assert.deepEqual(map.get('a1'), { developer: 'Blobfish Games', description: 'A potato.\nMore lines.', storeUrl: 'https://store/x' });
    assert.equal(map.has('a2'), false);
    assert.ok(map.get('a3').description.length <= 700);
    assert.ok(map.get('a3').description.endsWith('…'));
    assert.equal(parseHeroicStoreMeta('not json').size, 0);
});

test('parseHeroicStoreMeta — GOG `extra.genres` and the Amazon shape (top-level description, `extra.genres`, `extra.releaseDate` → year)', () => {
    const gog = parseHeroicStoreMeta(JSON.stringify({
        games: [{
            app_name: '1719140891', title: 'Hellpoint: The Thespian Feast', developer: 'Cradle Games',
            extra: { about: { description: 'A standalone story.', shortDescription: '' }, reqs: [], genres: ['Role-playing (RPG)', 'Adventure', 'Indie', 'Action', 'Fifth'] },
        }],
    }), 'games');
    assert.deepEqual(gog.get('1719140891'), {
        developer: 'Cradle Games', description: 'A standalone story.', genres: ['Role-playing (RPG)', 'Adventure', 'Indie', 'Action'],
    });
    const nile = parseHeroicStoreMeta(JSON.stringify({
        library: [{
            app_name: '6e99c309', title: 'Serial Cleaner', description: 'New game each week with Prime', developer: 'iFun4All',
            extra: { reqs: [], genres: ['Puzzle', 'Simulator'], releaseDate: '2017-07-11T00:00:00Z' },
        }],
    }));
    assert.deepEqual(nile.get('6e99c309'), {
        developer: 'iFun4All', description: 'New game each week with Prime', genres: ['Puzzle', 'Simulator'], year: 2017,
    });
});

const NILE_OWN = JSON.stringify([
    {
        __type: 'com.amazon.animusdistributionservice#Entitlement',
        product: {
            id: '6e99c309', title: 'Serial Cleaner',
            description: 'Slip on your flares, grab your shades and hop in your station wagon.',
            productDetail: { details: { developer: 'iFun4All', genres: ['Puzzle', 'Simulator', 'Adventure'], releaseDate: '2017-07-11T00:00:00Z', shortDescription: 'New game each week with Prime', gameModes: ['Single Player', 'Split screen'] } },
        },
    },
    { product: { id: 'bare', title: 'Bare' } },
    { product: { title: 'no id' } },
    null,
]);

test('parseNileLibrary — nile\'s own entitlements: the long description, developer, genres, year by product id', () => {
    const map = parseNileLibrary(NILE_OWN);
    assert.deepEqual(map.get('6e99c309'), {
        developer: 'iFun4All', description: 'Slip on your flares, grab your shades and hop in your station wagon.',
        genres: ['Puzzle', 'Simulator', 'Adventure'], year: 2017, modes: ['single-player', 'split-screen'],
    });
    assert.equal(map.has('bare'), false);
    assert.equal(map.size, 1);
    assert.equal(parseNileLibrary('{"not":"a list"}').size, 0);
    assert.equal(parseNileLibrary('nope').size, 0);
});

const GAMES_DB = JSON.stringify({
    __timestamp: { epic_Jaguar: 'Thu Dec 03 2026' },
    'gog_1207659001': {
        title: { '*': 'Thief II' },
        summary: { '*': '<video muted><source src="x.mp4"></video>\n<br>\n<b>The ultimate thief</b> is back! &amp; more', 'en-US': 'unused' },
        first_release_date: '2000-03-23T00:00:00+0000',
        game: {
            first_release_date: '2000-03-21T00:00:00+0000',
            genres: [{ name: { '*': 'Adventure', 'en-US': 'Adventure' } }, { name: { 'en-US': 'Shooter' } }, { name: null }],
            developers: [{ name: 'Looking Glass Studios' }],
            summary: { '*': 'game-level summary' },
            game_modes: [{ id: '1', name: 'Single player', slug: 'single-player' }, { name: 'Co-operative' }, null],
        },
    },
    'gog_onlyrelease': { first_release_date: '2015-05-01T00:00:00+0000', game: { summary: { '*': 'From the game.' } } },
    'epic_Jaguar': { summary: { '*': 'Descend into the depths.' }, game: { genres: [{ name: { '*': 'Indie' } }], developers: [] } },
    '__timestamp.gog_1207659001': 'Fri Dec 04 2026',
    'gog_empty': { game: {} },
});

test('parseGamesDbCache — localized summary (markup stripped), genres, first developer; the game\'s year before the release\'s', () => {
    const map = parseGamesDbCache(GAMES_DB);
    assert.deepEqual(map.get('gog_1207659001'), {
        developer: 'Looking Glass Studios', description: 'The ultimate thief is back! & more', genres: ['Adventure', 'Shooter'], year: 2000,
        modes: ['single-player', 'co-operative'],
    });
    assert.deepEqual(map.get('gog_onlyrelease'), { description: 'From the game.', year: 2015 });
    assert.deepEqual(map.get('epic_Jaguar'), { description: 'Descend into the depths.', genres: ['Indie'] });
    assert.equal(map.has('gog_empty'), false);
    assert.equal([...map.keys()].some((k) => k.startsWith('__')), false);
    assert.equal(parseGamesDbCache('[]').size, 0);
    assert.equal(parseGamesDbCache('{').size, 0);
});

test('get — the layers merge: GOG gets its year from the gamesdb, the library\'s own fields win', async () => {
    const root = tmpDir('gl-heroic-gog-');
    writeFile(root, 'store_cache/gog_library.json', JSON.stringify({
        games: [{ app_name: '1207659001', title: 'Thief II', developer: 'Library Dev', extra: { about: { description: 'Library text.' }, genres: ['RPG'] } }],
    }));
    writeFile(root, 'store_cache/gog_api_info.json', GAMES_DB);
    const m = createHeroicMetadata({ heroicConfigRoot: () => root });
    assert.deepEqual(await m.get({ appName: '1207659001', runner: 'gog' }), {
        developer: 'Library Dev', description: 'Library text.', genres: ['RPG'], year: 2000,
    });
    // Only in the gamesdb (the library file lacks the game) — still something to show.
    assert.deepEqual(await m.get({ appName: 'onlyrelease', runner: 'gog' }), { description: 'From the game.', year: 2015 });
});

test('get — Epic: a title-only library description is filled from the gamesdb (`epic_<appName>`)', async () => {
    const root = tmpDir('gl-heroic-epic-');
    writeFile(root, 'store_cache/legendary_library.json', JSON.stringify({
        library: [{ app_name: 'Jaguar', title: 'Subnautica', developer: 'Unknown Worlds', extra: { about: { description: 'Subnautica' }, storeUrl: 'https://s/x' } }],
    }));
    writeFile(root, 'store_cache/gog_api_info.json', GAMES_DB);
    const m = createHeroicMetadata({ heroicConfigRoot: () => root });
    assert.deepEqual(await m.get({ appName: 'Jaguar', runner: 'legendary' }), {
        developer: 'Unknown Worlds', description: 'Descend into the depths.', genres: ['Indie'], storeUrl: 'https://s/x',
    });
});

test('get — Amazon: nile\'s own library wins over the Heroic copy\'s blurb; no gamesdb lookup for nile', async () => {
    const root = tmpDir('gl-heroic-nile-');
    writeFile(root, 'store_cache/nile_library.json', JSON.stringify({
        library: [{ app_name: '6e99c309', title: 'Serial Cleaner', description: 'New game each week with Prime', developer: 'iFun4All', extra: { genres: ['Puzzle'] } }],
    }));
    writeFile(root, 'nile_config/nile/library.json', NILE_OWN);
    writeFile(root, 'store_cache/gog_api_info.json', JSON.stringify({ 'null_6e99c309': { summary: { '*': 'never' } } }));
    const m = createHeroicMetadata({ heroicConfigRoot: () => root });
    const meta = await m.get({ appName: '6e99c309', runner: 'nile' });
    assert.equal(meta.modes, undefined, 'the modes only feed the filter, not the details');
    assert.deepEqual(await m.facts({ appName: '6e99c309', runner: 'nile' }), {
        genres: ['Puzzle', 'Simulator', 'Adventure'], modes: ['single-player', 'split-screen'],
    });
    assert.deepEqual(await m.facts({ appName: 'unknown', runner: 'nile' }), {});
    assert.deepEqual(await m.facts(null), {});
    assert.equal(meta.description, 'Slip on your flares, grab your shades and hop in your station wagon.');
    assert.deepEqual(meta.genres, ['Puzzle', 'Simulator', 'Adventure']);
    assert.equal(meta.year, 2017);
    // Without nile's own file the Heroic copy is still used.
    fs.rmSync(path.join(root, 'nile_config'), { recursive: true });
    assert.equal((await m.get({ appName: '6e99c309', runner: 'nile' })).description, 'New game each week with Prime');
});

test('get — no file at all → null (no throw); a changed file is re-read by its mtime', async () => {
    const m = createHeroicMetadata({ heroicConfigRoot: () => '/no/such/heroic' });
    assert.equal(await m.get({ appName: 'x', runner: 'gog' }), null);
    assert.equal(await m.get(null), null);

    const root = tmpDir('gl-heroic-mtime-');
    const file = writeFile(root, 'store_cache/gog_api_info.json', JSON.stringify({ gog_g1: { game: { first_release_date: '2001-01-01T00:00:00Z' } } }));
    const live = createHeroicMetadata({ heroicConfigRoot: () => root });
    assert.deepEqual(await live.get({ appName: 'g1', runner: 'gog' }), { year: 2001 });
    fs.writeFileSync(file, JSON.stringify({ gog_g1: { game: { first_release_date: '2002-01-01T00:00:00Z' } } }));
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    assert.deepEqual(await live.get({ appName: 'g1', runner: 'gog' }), { year: 2002 });
});

test('facts — concurrent asks share one read of each layer file (a facets build asks for every game at once)', async (t) => {
    const root = tmpDir('gl-heroic-flight-');
    const file = writeFile(root, 'store_cache/legendary_library.json', LIB);
    const fsp = require('node:fs/promises');
    const reads = t.mock.method(fsp, 'readFile');
    const m = createHeroicMetadata({ heroicConfigRoot: () => root });
    await Promise.all(['a1', 'a2', 'a3'].map((appName) => m.facts({ appName, runner: 'legendary' })));
    assert.equal(reads.mock.calls.filter((c) => c.arguments[0] === file).length, 1);
});
