'use strict';

// lib/games/metadata/remote-json-cache.js — the per-game `{ v, fetchedAt, data }` cache of the nlib / Steam store answers: freshness
// (TTL + shape), the network switch, one download per file, a failure keeping the old data, stored misses.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('../../helpers/fs.js');
const { createRemoteJsonCache } = require('../../../lib/games/metadata/remote-json-cache.js');

const DAY = 24 * 3600 * 1000;

function setup({ answer = '{"name":"x"}', ok = true, allow = true, storeMisses = false, t = 100 * DAY, gate = Promise.resolve() } = {}) {
    const dir = tmpDir();
    const file = path.join(dir, 'sub', 'g.json');
    const urls = [];
    const logs = [];
    const cache = createRemoteJsonCache({
        version: 2, ttlMs: (data) => (data ? 30 * DAY : 3 * DAY), allowNetwork: () => allow, label: 'test meta', storeMisses,
        log: (m) => logs.push(m), now: () => t,
        download: async (url, dest) => {
            urls.push(url);
            await gate;
            if (ok) fs.writeFileSync(dest, answer);
            return { ok };
        },
    });
    const parse = (text) => {
        const j = JSON.parse(text);
        return j.name ? { title: j.name } : null;
    };
    const get = () => cache.get({ file, url: 'https://example.invalid/g', parse, id: 'g' });
    const seed = (copy) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(copy));
    };
    return { cache, file, urls, logs, get, seed, t };
}

test('remote-json-cache: no copy → downloaded, parsed, stored; the temp file removed', async () => {
    const s = setup();
    assert.deepEqual(await s.get(), { title: 'x' });
    assert.deepEqual(JSON.parse(fs.readFileSync(s.file, 'utf8')), { v: 2, fetchedAt: s.t, data: { title: 'x' } });
    assert.equal(s.urls.length, 1);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fs.existsSync(`${s.file}.download`), false);
});

test('remote-json-cache: a fresh copy is served without the network; a stale or older-shaped one is refetched', async () => {
    const s = setup();
    s.seed({ v: 2, fetchedAt: s.t - DAY, data: { title: 'old' } });
    assert.deepEqual(await s.get(), { title: 'old' });
    assert.equal(s.urls.length, 0);
    s.seed({ v: 1, fetchedAt: s.t - DAY, data: { title: 'old' } });
    assert.deepEqual(await s.get(), { title: 'x' });
    s.seed({ v: 2, fetchedAt: s.t - 31 * DAY, data: { title: 'old' } });
    assert.deepEqual(await s.get(), { title: 'x' });
    assert.equal(s.urls.length, 2);
});

test('remote-json-cache: switch off → the old copy whatever its age, no download', async () => {
    const s = setup({ allow: false });
    assert.equal(await s.get(), null);
    s.seed({ v: 1, fetchedAt: 0, data: { title: 'old' } });
    assert.deepEqual(await s.get(), { title: 'old' });
    assert.equal(s.urls.length, 0);
});

test('remote-json-cache: a failed download or an unusable answer keeps the old data', async () => {
    const failed = setup({ ok: false });
    failed.seed({ v: 2, fetchedAt: 0, data: { title: 'old' } });
    assert.deepEqual(await failed.get(), { title: 'old' });
    const broken = setup({ answer: '{ nope' });
    broken.seed({ v: 2, fetchedAt: 0, data: { title: 'old' } });
    assert.deepEqual(await broken.get(), { title: 'old' });
    assert.ok(broken.logs.some((l) => l.startsWith('test meta (g) error:')));
    const miss = setup({ answer: '{}' });
    miss.seed({ v: 2, fetchedAt: 0, data: { title: 'old' } });
    assert.deepEqual(await miss.get(), { title: 'old' });
    assert.equal(JSON.parse(fs.readFileSync(miss.file, 'utf8')).data.title, 'old');
});

test('remote-json-cache: storeMisses stores a null answer, fresh for the miss TTL', async () => {
    const s = setup({ answer: '{}', storeMisses: true });
    assert.equal(await s.get(), null);
    const copy = JSON.parse(fs.readFileSync(s.file, 'utf8'));
    assert.equal(copy.data, null);
    assert.equal(s.cache.isFresh(copy), true);
    assert.equal(s.cache.isFresh({ ...copy, fetchedAt: s.t - 4 * DAY }), false);
    assert.equal(s.cache.isFresh({ v: 2, fetchedAt: s.t - 4 * DAY, data: {} }), true);
});

test('remote-json-cache: parallel calls share one download', async () => {
    /** @type {() => void} */
    let open = () => {};
    const s = setup({ gate: new Promise((r) => { open = r; }) });
    const a = s.get();
    const b = s.get();
    while (!s.urls.length) await new Promise((r) => setTimeout(r, 1));
    await new Promise((r) => setTimeout(r, 5)); // the second call is past its cache read too
    open();
    assert.deepEqual(await a, await b);
    assert.equal(s.urls.length, 1);
});
