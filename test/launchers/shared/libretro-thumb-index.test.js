'use strict';

// lib/launchers/shared/libretro-thumb-index.js — one libretro-thumbnails repo's boxart listing (GitHub API, 30 days on disk) and the
// remote names of a playlist item. A fake download, no network.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../../helpers/fs.js');
const {
    createLibretroThumbIndex, parseTreeListing, defaultLibretroIndexDir, LIBRETRO_INDEX_TTL_MS,
} = require('../../../lib/launchers/shared/libretro-thumb-index.js');

const NES = 'Nintendo - Nintendo Entertainment System';
const API = 'https://api.github.com/repos/libretro-thumbnails';

function tree(entries, truncated = false) {
    return JSON.stringify({
        sha: 'x', truncated,
        tree: entries.map(([p, size, mode = '100644']) => ({ path: p, mode, type: 'blob', size })),
    });
}

// url → body string or a status number; records the URLs + the options.
function fakeApi(routes) {
    const calls = [];
    const download = async (url, dest, opts) => {
        calls.push({ url, opts });
        const body = routes[url];
        if (body === undefined || typeof body === 'number') return { ok: false, status: body || 0 };
        fs.writeFileSync(dest, body);
        return { ok: true, status: 200 };
    };
    return { calls, download };
}

test('parseTreeListing — the .png blobs without extension, a symlink with size 0, other entries dropped', () => {
    const out = parseTreeListing(tree([['A (USA).png', 1000], ['B (USA).png', 25, '120000'], ['readme.txt', 5], ['C (USA).jpg', 9]]));
    assert.deepEqual(out, { names: ['A (USA)', 'B (USA)'], sizes: [1000, 0], truncated: false });
    assert.equal(parseTreeListing(tree([], true)).truncated, true);
});

test('defaultLibretroIndexDir — under covers/ (emptied by "Clear cache")', () => {
    assert.match(defaultLibretroIndexDir(), /launchers-launcher\/covers\/libretro-index$/);
});

test('lookup — one API request with a User-Agent, stored on disk; the next index reads the disk, no network', async () => {
    const dir = tmpDir('gl-lti-');
    const url = `${API}/Nintendo_-_Nintendo_Entertainment_System/git/trees/master:Named_Boxarts`;
    const api = fakeApi({ [url]: tree([['1942 (Japan, USA) (En).png', 700000]]) });
    const idx = createLibretroThumbIndex({ download: api.download, dir });
    const [a, b] = await Promise.all([idx.lookup(NES), idx.lookup(NES)]); // in flight once
    assert.equal(api.calls.length, 1);
    assert.equal(api.calls[0].opts.headers['User-Agent'], 'launchers-launcher');
    assert.equal(a, b);
    assert.ok(a.lookup.names.has('1942 (Japan, USA) (En)'));
    assert.equal(a.sizes.get('1942 (Japan, USA) (En)'), 700000);
    assert.ok(fs.existsSync(path.join(dir, 'Nintendo_-_Nintendo_Entertainment_System.json')));
    assert.deepEqual(fs.readdirSync(dir), ['Nintendo_-_Nintendo_Entertainment_System.json'], 'the temp listing is removed');

    const again = fakeApi({});
    const idx2 = createLibretroThumbIndex({ download: again.download, dir });
    assert.ok((await idx2.lookup(NES)).lookup.names.has('1942 (Japan, USA) (En)'));
    assert.equal(again.calls.length, 0);
});

test('lookup — an old listing is fetched again after 30 days; a failed refresh keeps the old one', async () => {
    const dir = tmpDir('gl-lti-');
    let t = 1_000_000;
    const url = `${API}/Nintendo_-_Nintendo_64/git/trees/master:Named_Boxarts`;
    const first = fakeApi({ [url]: tree([['Old (USA).png', 1]]) });
    await createLibretroThumbIndex({ download: first.download, dir, now: () => t }).lookup('Nintendo - Nintendo 64');
    t += LIBRETRO_INDEX_TTL_MS + 1;
    const fresh = fakeApi({ [url]: tree([['New (USA).png', 1]]) });
    assert.ok((await createLibretroThumbIndex({ download: fresh.download, dir, now: () => t }).lookup('Nintendo - Nintendo 64'))
        .lookup.names.has('New (USA)'));
    t += LIBRETRO_INDEX_TTL_MS + 1;
    const down = fakeApi({ [url]: 403 });
    assert.ok((await createLibretroThumbIndex({ download: down.download, dir, now: () => t }).lookup('Nintendo - Nintendo 64'))
        .lookup.names.has('New (USA)'));
});

test('lookup — 404 is an empty listing (stored); a rate limit / network error is null and not retried for a while', async () => {
    const dir = tmpDir('gl-lti-');
    let t = 0;
    const api = fakeApi({ [`${API}/DOS/git/trees/master:Named_Boxarts`]: 404, [`${API}/Sega_-_SG-1000/git/trees/master:Named_Boxarts`]: 403 });
    const idx = createLibretroThumbIndex({ download: api.download, dir, now: () => t });
    assert.equal((await idx.lookup('DOS')).lookup.names.size, 0);
    assert.ok(fs.existsSync(path.join(dir, 'DOS.json')));
    assert.equal(await idx.lookup('Sega - SG-1000'), null);
    assert.equal(await idx.lookup('Sega - SG-1000'), null);
    assert.equal(api.calls.length, 2, 'the failed repo is not asked again at once');
    t += 16 * 60 * 1000;
    await idx.lookup('Sega - SG-1000');
    assert.equal(api.calls.length, 3);
});

test('lookup — a stale listing whose refresh failed is read once, not per cover; past the retry pause the API is asked again', async () => {
    const dir = tmpDir('gl-lti-');
    let t = 1_000_000;
    const url = `${API}/Nintendo_-_Nintendo_64/git/trees/master:Named_Boxarts`;
    await createLibretroThumbIndex({ download: fakeApi({ [url]: tree([['Old (USA).png', 1]]) }).download, dir, now: () => t })
        .lookup('Nintendo - Nintendo 64');
    t += LIBRETRO_INDEX_TTL_MS + 1;
    const down = fakeApi({ [url]: 403 });
    const idx = createLibretroThumbIndex({ download: down.download, dir, now: () => t });
    const reads = [];
    const readFile = fs.promises.readFile;
    fs.promises.readFile = function (...args) { reads.push(String(args[0])); return readFile.apply(this, args); };
    try {
        const first = await idx.lookup('Nintendo - Nintendo 64');
        assert.equal(await idx.lookup('Nintendo - Nintendo 64'), first);
        assert.equal(await idx.lookup('Nintendo - Nintendo 64'), first);
        assert.equal(down.calls.length, 1);
        assert.equal(reads.filter((p) => p.endsWith('Nintendo_-_Nintendo_64.json')).length, 1, 'the stored listing is read once');
        t += 16 * 60 * 1000;
        assert.ok((await idx.lookup('Nintendo - Nintendo 64')).lookup.names.has('Old (USA)'));
        assert.equal(down.calls.length, 2);
    } finally {
        fs.promises.readFile = readFile;
    }
});

test('lookup — MAME 2003-Plus reads the MAME repo', async () => {
    const api = fakeApi({ [`${API}/MAME/git/trees/master:Named_Boxarts`]: tree([['Galaga (Namco rev. B).png', 1]]) });
    const idx = createLibretroThumbIndex({ download: api.download, dir: tmpDir('gl-lti-') });
    assert.ok((await idx.lookup('MAME 2003-Plus')).lookup.names.has('Galaga (Namco rev. B)'));
});

test('namesFor — the listing\'s match (mirror only), nothing when it has none, blind tries without a listing', async () => {
    const dir = tmpDir('gl-lti-');
    const api = fakeApi({ [`${API}/Nintendo_-_Nintendo_Entertainment_System/git/trees/master:Named_Boxarts`]: tree([['1942 (Japan, USA) (En).png', 1]]) });
    const idx = createLibretroThumbIndex({ download: api.download, dir });
    assert.deepEqual(await idx.namesFor(NES, { label: '1942 (Japan, USA) (Capcom)', romPath: '/n/1942 (Japan, USA) (En).nes' }),
        { names: ['1942 (Japan, USA) (En)'], mirrorOnly: true });
    assert.equal(await idx.namesFor(NES, { label: 'Hack (Unl)', romPath: '/n/Hack.nes' }), null);
    const offline = createLibretroThumbIndex({ download: fakeApi({}).download, dir: tmpDir('gl-lti-') });
    assert.deepEqual(await offline.namesFor(NES, { label: 'A & B (USA)', romPath: '/n/A & B (USA) (En).nes' }),
        { names: ['A _ B (USA)', 'A _ B (USA) (En)'], mirrorOnly: false });
});
