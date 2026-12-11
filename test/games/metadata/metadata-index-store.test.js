'use strict';

// lib/games/metadata/metadata-index-store.js — the worker-built index of the gametdb / rdb-serial / retroarch providers: the versioned
// file, the mtime-checked memory copy, one rebuild per key, one miss re-index per run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('../../helpers/fs.js');
const { createMetadataIndexStore } = require('../../../lib/games/metadata/metadata-index-store.js');

function setup(opts = {}) {
    const cacheDir = path.join(tmpDir(), 'idx');
    const logs = [];
    const rebuilt = [];
    const store = createMetadataIndexStore({
        cacheDir, version: 3, tag: 'test-meta', log: (m) => logs.push(m),
        rebuild: async (key) => { rebuilt.push(key); },
        ...opts,
    });
    return { cacheDir, logs, rebuilt, store };
}

test('metadata-index-store: write → read round trip, the counts logged; a missing index reads null', async () => {
    const { cacheDir, logs, store } = setup();
    assert.equal(await store.read('a'), null);
    await store.write('a', { sig: 'x', entries: { g1: { genres: ['RPG'] }, g2: null } });
    const data = await store.read('a');
    assert.deepEqual(data, { version: 3, sig: 'x', entries: { g1: { genres: ['RPG'] }, g2: null } });
    assert.ok(fs.existsSync(path.join(cacheDir, 'a.json')));
    assert.ok(logs.includes('[test-meta] a: 2 games indexed, 1 with details'));
});

test('metadata-index-store: another version or a broken file reads as missing', async () => {
    const { cacheDir, store } = setup();
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, 'old.json'), JSON.stringify({ version: 2, entries: {} }));
    fs.writeFileSync(path.join(cacheDir, 'bad.json'), '{ nope');
    fs.writeFileSync(path.join(cacheDir, 'flat.json'), JSON.stringify({ version: 3, entries: 'x' }));
    assert.equal(await store.read('old'), null);
    assert.equal(await store.read('bad'), null);
    assert.equal(await store.read('flat'), null);
});

test('metadata-index-store: a rewritten file (new mtime) is read again, an unchanged one comes from memory', async () => {
    const { cacheDir, store } = setup();
    await store.write('a', { entries: { g: 1 } });
    const first = await store.read('a');
    assert.equal(await store.read('a'), first);
    const file = path.join(cacheDir, 'a.json');
    fs.writeFileSync(file, JSON.stringify({ version: 3, entries: { g: 2 } }));
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    assert.deepEqual((await store.read('a')).entries, { g: 2 });
});

test('metadata-index-store: refreshOnce runs one rebuild per key at a time and logs a failure', async () => {
    let calls = 0;
    /** @type {() => void} */
    let finish = () => {};
    const { logs, store } = setup({
        rebuild: () => { calls++; return new Promise((_, reject) => { finish = () => reject(new Error('worker died')); }); },
    });
    const a = store.refreshOnce('k');
    const b = store.refreshOnce('k');
    assert.equal(a, b);
    finish();
    await a;
    assert.equal(calls, 1);
    assert.ok(logs.includes('[test-meta] k error: worker died'));
});

test('metadata-index-store: missed re-indexes once per miss key per run', async () => {
    const { rebuilt, store } = setup();
    store.missed('src', 'src:1');
    await store.refreshOnce('src');
    store.missed('src', 'src:1');
    store.missed('src', 'src:2');
    await store.refreshOnce('src');
    assert.deepEqual(rebuilt, ['src', 'src']);
});
