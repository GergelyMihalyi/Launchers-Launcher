'use strict';

// lib/games/metadata/nlib-metadata.js — the Switch (Ryujinx) games' description and banner from api.nlib.cc (no screenshots: only the
// ones Ryujinx saved itself are shown — emulator-screenshots.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('../../helpers/fs.js');
const { createNlibMetadata, parseNlibJson, JSON_TTL_MS } = require('../../../lib/games/metadata/nlib-metadata.js');

const ID = '01007EF00011E000';
// The real answer's shape (2026-12-02), shortened.
const ANSWER = JSON.stringify({
    description: 'Forget everything you know.\r\n',
    id: ID, name: 'The Legend of Zelda™: Breath of the Wild', publisher: 'Nintendo', releaseDate: '2017-03-03',
    category: ['Adventure', 'Action', 'RPG', 'Other'], developer: null, numberOfPlayers: 1,
    icon: `http://api.nlib.cc/nx/${ID}/icon`, banner: `http://evil.example/banner`,
    screens: { count: 6, screenshots: ['http://evil.example/1'] },
});

test('parseNlibJson — description, publisher as developer, genres without "Other", year, players; garbage → null', () => {
    assert.deepEqual(parseNlibJson(ANSWER), {
        description: 'Forget everything you know.', developer: 'Nintendo', genres: ['Adventure', 'Action', 'RPG'], year: 2017, players: 1,
    });
    assert.equal(parseNlibJson(JSON.stringify({ name: 'x', numberOfPlayers: 0 })).players, undefined);
    assert.equal(parseNlibJson(JSON.stringify({ name: 'x', numberOfPlayers: '4' })).players, undefined);
    assert.equal(parseNlibJson('not json'), null);
    assert.equal(parseNlibJson('{"error":"not found"}'), null);
});

function harness({ allowNetwork = true, now = () => 1e12, fail = false } = {}) {
    const dir = tmpDir('gl-nlib-');
    const urls = [];
    const nlib = createNlibMetadata({
        cacheDir: dir,
        download: async (url, dest) => {
            urls.push(url);
            if (fail) return false;
            fs.writeFileSync(dest, url.endsWith(ID) ? ANSWER : 'jpg');
            return true;
        },
        allowNetwork: () => allowNetwork,
        now,
    });
    return { dir, urls, nlib };
}

test('get — JSON + banner (hero) from URLs BUILT from the title id, NO screenshots downloaded; the second call is offline', async () => {
    const { dir, urls, nlib } = harness();
    const meta = await nlib.get(ID.toLowerCase());
    assert.deepEqual(meta, {
        description: 'Forget everything you know.', developer: 'Nintendo', genres: ['Adventure', 'Action', 'RPG'], year: 2017, players: 1,
        hero: path.join(dir, ID, 'banner.jpg'),
    });
    assert.deepEqual([...urls].sort(), [`https://api.nlib.cc/nx/${ID}`, `https://api.nlib.cc/nx/${ID}/banner`].sort());
    assert.ok(!urls.some((u) => u.includes('evil') || u.includes('/screen')));
    await nlib.get(ID);
    assert.equal(urls.length, 2);
});

test('get — a JSON cached by an older version (with `screenCount`) gives only the known fields', async () => {
    const dir = tmpDir('gl-nlib-old-');
    fs.writeFileSync(path.join(dir, `${ID}.json`), JSON.stringify({ fetchedAt: 1e12, data: { developer: 'Nintendo', screenCount: 6 } }));
    const nlib = createNlibMetadata({ cacheDir: dir, download: async () => false, allowNetwork: () => false, now: () => 1e12 });
    assert.deepEqual(await nlib.get(ID), { developer: 'Nintendo' });
});

test('get — switch off: only what is on disk; nothing → null; an invalid id is never requested', async () => {
    let allow = true;
    const dir = tmpDir('gl-nlib-off-');
    const urls = [];
    const nlib = createNlibMetadata({
        cacheDir: dir, allowNetwork: () => allow,
        download: async (url, dest) => { urls.push(url); fs.writeFileSync(dest, url.endsWith(ID) ? ANSWER : 'jpg'); return true; },
    });
    allow = false;
    assert.equal(await nlib.get(ID), null);
    assert.equal(await nlib.get('../../etc'), null);
    assert.equal(urls.length, 0);
    allow = true;
    await nlib.prefetch([ID, ID, 'bad']); // JSON only, deduped
    assert.deepEqual(urls, [`https://api.nlib.cc/nx/${ID}`]);
    allow = false;
    const meta = await nlib.get(ID);
    assert.equal(meta.developer, 'Nintendo');
    assert.equal(meta.hero, undefined); // the banner was not downloaded yet
});

test('a JSON cached before the players (no `v`) is refetched with the switch on; peek reads the disk only', async () => {
    const { dir, urls, nlib } = harness();
    fs.writeFileSync(path.join(dir, `${ID}.json`), JSON.stringify({ fetchedAt: 1e12, data: { developer: 'Old' } }));
    assert.equal((await nlib.peek(ID)).developer, 'Old');
    await nlib.prefetch([ID]);
    assert.deepEqual(urls, [`https://api.nlib.cc/nx/${ID}`]);
    assert.equal((await nlib.peek(ID.toLowerCase())).players, 1);
    assert.equal(await nlib.peek('0100000000000000'), null);
    assert.equal(await nlib.peek('bad'), null);
    assert.equal(urls.length, 1, 'peek never downloads');
});

test('get — after the TTL refetched; a failed refetch keeps the old data', async () => {
    let t = 1e12;
    const ok = harness({ now: () => t });
    await ok.nlib.prefetch([ID]);
    const failing = createNlibMetadata({ cacheDir: ok.dir, download: async () => false, allowNetwork: () => true, now: () => t + JSON_TTL_MS + 1 });
    assert.equal((await failing.get(ID)).developer, 'Nintendo');
});
