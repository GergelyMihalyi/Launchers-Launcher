'use strict';

// lib/games/metadata/steam-metadata.js — the Steam client's offline caches (librarycache JSON, screenshots, the hero in both layouts) and the
// disk-cached store API layer. The JSON shapes follow the real files of the test machine (2026-11-30).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const sm = require('../../../lib/games/metadata/steam-metadata.js');

const LIBCACHE = JSON.stringify([
    ['achievements', { version: 2, data: { vecHighlight: [], nTotal: 57, nAchieved: 7 } }],
    ['descriptions', { version: 1, data: { strFullDescription: '[p]x[/p]', strSnippet: 'A &quot;plague&quot; game.' } }],
    ['associations', { version: 2, data: { rgDevelopers: [{ strName: 'Ndemic Creations', strURL: 'https://x' }] } }],
    ['usernews', { version: 1, data: [] }],
]);

test('parseLibraryCacheJson — achievements / snippet (entities decoded) / developer; broken or empty → empties', () => {
    assert.deepEqual(sm.parseLibraryCacheJson(LIBCACHE), {
        achievements: { achieved: 7, total: 57 }, description: 'A "plague" game.', developer: 'Ndemic Creations',
    });
    const none = JSON.stringify([['achievements', { version: 2, data: { nTotal: 0, nAchieved: 0 } }]]);
    assert.equal(sm.parseLibraryCacheJson(none).achievements, null); // a game without achievements
    assert.deepEqual(sm.parseLibraryCacheJson('nope'), { achievements: null, description: '', developer: '' });
});

test('parseStoreAppDetails — description (markup stripped), genres, year from the localized date, developer, genre / category ids; a miss → null', () => {
    const text = JSON.stringify({ 620: { success: true, data: {
        short_description: 'Portal&#39;s <b>sequel</b>.', genres: [{ id: '1', description: 'Akció' }, { id: '2', description: 'Kaland' }],
        release_date: { coming_soon: false, date: '2011. ápr. 18.' }, developers: ['Valve'],
        categories: [{ id: 2, description: 'Single-player' }, { id: 39, description: 'Shared/Split Screen Co-op' }, { id: 'x' }],
    } } });
    assert.deepEqual(sm.parseStoreAppDetails(text, '620'), {
        description: "Portal's sequel.", genres: ['Akció', 'Kaland'], year: 2011, developer: 'Valve', genreIds: [1, 2], categories: [2, 39],
    });
    assert.equal(sm.parseStoreAppDetails(JSON.stringify({ 620: { success: false } }), '620'), null);
    // an unusable answer is not a miss: it throws, so the cache keeps the old data
    for (const bad of ['x', 'null', '<html></html>', '{}', JSON.stringify({ 730: { success: false } }), JSON.stringify({ 620: { success: true } })]) {
        assert.throws(() => sm.parseStoreAppDetails(bad, '620'), undefined, bad);
    }
});

test('createSteamStore — an expired good copy survives an unusable 200 answer; the store\'s own miss is stored', async () => {
    const cacheDir = tmpDir('gl-steamstore-bad-');
    let answer = JSON.stringify({ 620: { success: true, data: { short_description: 'S', genres: [], developers: ['Valve'] } } });
    let now = 1e12;
    const store = sm.createSteamStore({
        cacheDir, allowNetwork: () => true, language: () => 'en', now: () => now,
        download: async (url, dest) => { fs.writeFileSync(dest, answer); return { ok: true, status: 200 }; },
    });
    assert.equal((await store.get('620')).description, 'S');
    const file = path.join(cacheDir, '620-english.json');
    for (const bad of ['null', '<html>rate limited</html>']) {
        now += sm.STORE_TTL_MS + 1;
        answer = bad;
        assert.equal((await store.get('620')).description, 'S', bad);
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).data.description, 'S', `${bad}: the good copy stays on disk`);
        assert.equal((await store.peek('620')).description, 'S');
    }
    now += sm.STORE_TTL_MS + 1;
    answer = JSON.stringify({ 620: { success: false } });
    assert.equal(await store.get('620'), null);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).data, null, 'a real miss is stored');
});

test('readSteamLocalMeta / findSteamScreenshots — the newest user copy; thumbnails preferred, newest first, count', async () => {
    const root = tmpDir('gl-steammeta-');
    writeFile(root, 'userdata/111/config/librarycache/620.json', LIBCACHE);
    const meta = await sm.readSteamLocalMeta(root, '620');
    assert.equal(meta.achievements.total, 57);
    assert.equal((await sm.readSteamLocalMeta(root, '999')).achievements, null);
    const shots = 'userdata/111/760/remote/620/screenshots';
    for (const [i, n] of ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'].entries()) {
        writeFile(root, `${shots}/${n}`, 'x');
        fs.utimesSync(path.join(root, shots, n), new Date(1000 * (i + 1)), new Date(1000 * (i + 1)));
    }
    writeFile(root, `${shots}/thumbnails/d.jpg`, 't');
    const res = await sm.findSteamScreenshots(root, '620');
    assert.equal(res.count, 4);
    assert.deepEqual(res.thumbs, [path.join(root, shots, 'thumbnails', 'd.jpg'), path.join(root, shots, 'c.jpg'), path.join(root, shots, 'b.jpg')]);
    // the zoomed viewer's list: every full-size original, newest first
    assert.deepEqual(res.full, ['d.jpg', 'c.jpg', 'b.jpg', 'a.jpg'].map((n) => path.join(root, shots, n)));
    assert.equal(await sm.findSteamScreenshots(root, '999'), null);
});

test('findSteamHero — the flat layout first, else the newer hash subfolder; none → null', () => {
    const root = tmpDir('gl-steamhero-');
    writeFile(root, 'appcache/librarycache/1/library_hero.jpg', 'x');
    writeFile(root, 'appcache/librarycache/2/abcdef/library_hero.jpg', 'x');
    writeFile(root, 'appcache/librarycache/3/abcdef/library_capsule.jpg', 'x');
    assert.equal(sm.findSteamHero(root, '1'), path.join(root, 'appcache/librarycache/1/library_hero.jpg'));
    assert.equal(sm.findSteamHero(root, '2'), path.join(root, 'appcache/librarycache/2/abcdef/library_hero.jpg'));
    writeFile(root, 'appcache/librarycache/1/logo.png', 'x');
    writeFile(root, 'appcache/librarycache/2/abcdef/logo.png', 'x');
    assert.equal(sm.findSteamLogo(root, '1'), path.join(root, 'appcache/librarycache/1/logo.png'));
    assert.equal(sm.findSteamLogo(root, '2'), path.join(root, 'appcache/librarycache/2/abcdef/logo.png'));
    assert.equal(sm.findSteamLogo(root, '3'), null);
    assert.equal(sm.findSteamHero(root, '3'), null);
});

test('createSteamStore — only with the switch on; disk cache per language; fresh → no request; a failed request is not cached', async () => {
    const cacheDir = tmpDir('gl-steamstore-');
    const calls = [];
    let net = true;
    let answer = JSON.stringify({ 620: { success: true, data: { short_description: 'S', genres: [], release_date: { date: '2011' }, developers: ['Valve'] } } });
    let now = 1e12;
    const store = sm.createSteamStore({
        cacheDir, allowNetwork: () => net, language: () => 'en', now: () => now,
        download: async (url, dest) => { calls.push(url); if (!answer) return { ok: false, status: 0 }; fs.writeFileSync(dest, answer); return { ok: true, status: 200 }; },
    });
    assert.deepEqual(await store.get('620'), { description: 'S', genres: [], year: 2011, developer: 'Valve', genreIds: [], categories: [] });
    assert.match(calls[0], /appids=620&l=english$/);
    assert.ok(fs.existsSync(path.join(cacheDir, '620-english.json')));
    await store.get('620');
    assert.equal(calls.length, 1, 'fresh cache → no second request');
    now += sm.STORE_TTL_MS + 1;
    answer = null; // expired + the request fails → the old data stays
    assert.equal((await store.get('620')).description, 'S');
    net = false;
    assert.equal(await store.get('730'), null); // switch off, nothing cached → null, no request
    assert.equal(calls.length, 2);
});

test('createSteamStore — an older-shape copy is refetched (switch on), used as is offline; peek reads either language; prefetch skips the fresh', async () => {
    const cacheDir = tmpDir('gl-steamstore2-');
    const calls = [];
    const sleeps = [];
    let net = false;
    const now = 1e12;
    const answer = (id) => JSON.stringify({ [id]: { success: true, data: { short_description: 'S', genres: [{ id: '3' }], categories: [{ id: 24 }] } } });
    const store = sm.createSteamStore({
        cacheDir, allowNetwork: () => net, language: () => 'hu', now: () => now, sleep: async (ms) => { sleeps.push(ms); }, gapMs: 7,
        download: async (url, dest) => { calls.push(url); fs.writeFileSync(dest, answer(/appids=(\d+)/.exec(url)[1])); return { ok: true }; },
    });
    // a copy written before the filter (no `v`): offline it is used, the switch on refetches it
    fs.writeFileSync(path.join(cacheDir, '620-english.json'), JSON.stringify({ fetchedAt: now, data: { description: 'old' } }));
    fs.writeFileSync(path.join(cacheDir, '620-hungarian.json'), JSON.stringify({ fetchedAt: now, data: { description: 'régi' } }));
    assert.equal((await store.get('620')).description, 'régi');
    assert.equal((await store.peek('620')).description, 'régi');
    assert.equal(await store.peek('999'), null);
    fs.rmSync(path.join(cacheDir, '620-hungarian.json'));
    assert.equal((await store.peek('620')).description, 'old', 'the other language copy');
    net = true;
    assert.deepEqual((await store.get('620')).genreIds, [3]);
    assert.equal(calls.length, 1);
    await store.prefetch(['620', '730', 'x', '440', '730']);
    assert.equal(calls.length, 3, '620 is fresh now; 730 + 440 fetched once each; a non-numeric id is skipped');
    assert.deepEqual(sleeps, [7], 'one gap between the two requests');
    assert.deepEqual((await store.peek('440')).categories, [24]);
    net = false;
    await store.prefetch(['1', '2']);
    assert.equal(calls.length, 3, 'switch off → nothing');
});
