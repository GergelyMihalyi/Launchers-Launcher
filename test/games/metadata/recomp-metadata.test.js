'use strict';

// lib/games/metadata/recomp-metadata.js — the RecompLauncher games' details from its own catalog copy (text) + hero / logo pictures.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const { recompDetails, createRecompMetadata } = require('../../../lib/games/metadata/recomp-metadata.js');

const FACTS = {
    author: 'Sacrappy', blurb: 'A native port.', description: '', summary: 'Link must save Hyrule.', developer: 'Nintendo',
    released: '1998-11-21', genres: ['Adventure'],
};

test('recompDetails — own description first, else blurb + the original summary; author before the original developer; year', () => {
    assert.deepEqual(recompDetails(FACTS), {
        description: 'A native port.\n\nLink must save Hyrule.', developer: 'Sacrappy', genres: ['Adventure'], year: 1998,
    });
    assert.equal(recompDetails({ ...FACTS, description: 'Own\r\n\n\n\ntext' }).description, 'Own\n\ntext');
    assert.equal(recompDetails({ ...FACTS, author: '' }).developer, 'Nintendo');
    const long = recompDetails({ ...FACTS, description: 'x'.repeat(2000) }).description;
    assert.equal(long.length, 700);
    assert.ok(long.endsWith('…'));
    assert.equal(recompDetails({ genres: [], released: 'soon' }), null);
    assert.equal(recompDetails(null), null);
});

function setup({ cached = {}, allow = true, entry = { name: 'HeyListen', hero: 'https://x/hero.jpg', logo: 'https://x/logo.png', facts: FACTS } } = {}) {
    const cacheDir = path.join(tmpDir('recomp-meta-'), 'recomplauncher-meta');
    const downloads = [];
    const meta = createRecompMetadata({
        sources: {
            recomplauncher: {
                entry: (p) => (p.recompId === 'heylisten' ? entry : null),
                cachedImage: (url) => cached[url] || null,
                key: (p) => p.recompId,
            },
        },
        cacheDir,
        allowNetwork: () => allow,
        download: async (url, dest) => {
            downloads.push(url);
            writeFile(path.dirname(dest), path.basename(dest), 'jpeg');
            return { ok: true };
        },
    });
    return { meta, cacheDir, downloads };
}

test('get — RecompLauncher\'s own cached hero + logo, no download', async () => {
    const { meta, downloads } = setup({ cached: { 'https://x/hero.jpg': '/rl/cache/img/abc', 'https://x/logo.png': '/rl/cache/img/def' } });
    const out = await meta.get('recomplauncher', { recompId: 'heylisten' });
    assert.equal(out.hero, '/rl/cache/img/abc');
    assert.equal(out.logo, '/rl/cache/img/def');
    assert.equal(out.developer, 'Sacrappy');
    assert.deepEqual(downloads, []);
    assert.equal(await meta.get('recomplauncher', { recompId: 'nope' }), null);
    assert.equal(await meta.get('unknown', { recompId: 'heylisten' }), null);
});

test('get — uncached hero: downloaded once with the switch on, text only with it off', async () => {
    const off = setup({ allow: false });
    const textOnly = await off.meta.get('recomplauncher', { recompId: 'heylisten' });
    assert.equal(textOnly.hero, undefined);
    assert.equal(textOnly.logo, undefined);
    assert.equal(textOnly.year, 1998);
    assert.deepEqual(off.downloads, []);

    const on = setup();
    const out = await on.meta.get('recomplauncher', { recompId: 'heylisten' });
    assert.equal(out.hero, path.join(on.cacheDir, 'heylisten-hero.jpg'));
    assert.equal(out.logo, path.join(on.cacheDir, 'heylisten-logo.png'));
    assert.ok(fs.existsSync(out.hero) && fs.existsSync(out.logo));
    await on.meta.get('recomplauncher', { recompId: 'heylisten' });
    assert.deepEqual(on.downloads, ['https://x/hero.jpg', 'https://x/logo.png']);
});

test('get — no hero: the logo is not fetched either (it only goes over its banner)', async () => {
    const { meta, downloads } = setup({ entry: { name: 'HeyListen', hero: '', logo: 'https://x/logo.png', facts: FACTS } });
    const out = await meta.get('recomplauncher', { recompId: 'heylisten' });
    assert.equal(out.logo, undefined);
    assert.deepEqual(downloads, []);
});
