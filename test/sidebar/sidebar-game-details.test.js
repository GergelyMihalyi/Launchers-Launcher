'use strict';

// renderer/sidebar/sidebar-game-details.js — the pure parts of the selected strip game's details: the day-relative "last played", the facts
// from a `get-game-details` response, the screenshot slots, the stale-while-refetch cache lookup.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const {
    sidebarLastPlayed, sidebarGameFacts, sidebarShots, sidebarShotSlots, sidebarDetailsLookup,
} = requireRenderer('sidebar/sidebar-game-details.js');

test('sidebarLastPlayed — today / yesterday / N days / a date after 30 days; nothing for 0', () => {
    const now = new Date(2026, 10, 30, 15, 0).getTime();
    assert.deepEqual(sidebarLastPlayed(new Date(2026, 10, 30, 1, 0).getTime(), now), { key: 'sidebar.today' });
    assert.deepEqual(sidebarLastPlayed(new Date(2026, 10, 29, 23, 0).getTime(), now), { key: 'sidebar.yesterday' });
    assert.deepEqual(sidebarLastPlayed(new Date(2026, 10, 25, 12, 0).getTime(), now), { key: 'sidebar.daysAgo', n: 5 });
    const old = new Date(2026, 5, 1).getTime();
    assert.deepEqual(sidebarLastPlayed(old, now), { date: old });
    assert.equal(sidebarLastPlayed(0, now), null);
    assert.equal(sidebarLastPlayed(NaN, now), null);
});

test('sidebarGameFacts — the client\'s own playtime first, the later last-played, metadata; a failed response → empties', () => {
    const f = sidebarGameFacts({
        ok: true,
        native: { playtimeMs: 7200000, lastPlayedAt: 1000, label: 'Steam' },
        launcher: { totalMs: 60000, lastLaunchedAt: new Date(5000).toISOString(), count: 1 },
        metadata: { description: 'D', developer: 'Dev', hero: '/h.jpg', logo: '/l.png', genres: ['RPG'], year: 2020,
            achievements: { achieved: 7, total: 57 }, screenshots: { count: 5, thumbs: ['/a.jpg'] } },
    });
    assert.deepEqual(f, { playtimeMs: 7200000, lastMs: 5000, description: 'D', developer: 'Dev', hero: '/h.jpg', logo: '/l.png', genres: ['RPG'], year: 2020,
        achievements: { achieved: 7, total: 57 }, screenshots: { count: 5, thumbs: ['/a.jpg'], full: ['/a.jpg'] } });
    assert.equal(sidebarGameFacts({ ok: true, metadata: { achievements: { achieved: 0, total: 0 } } }).achievements, null);
    assert.equal(sidebarGameFacts({ ok: true, launcher: { totalMs: 60000 } }).playtimeMs, 60000);
    // the title art only goes with its hero
    assert.equal(sidebarGameFacts({ ok: true, metadata: { logo: '/l.png' } }).logo, null);
    assert.deepEqual(sidebarGameFacts({ ok: false }), {
        playtimeMs: 0, lastMs: 0, description: '', developer: '', hero: null, logo: null, genres: [], year: null, achievements: null,
        screenshots: null,
    });
});

test('sidebarShots — `full` kept, an older answer without it → the thumbnails; nothing / zero → null', () => {
    assert.deepEqual(sidebarShots({ count: 4, thumbs: ['/t1'], full: ['/f1', '/f2'] }), { count: 4, thumbs: ['/t1'], full: ['/f1', '/f2'] });
    assert.deepEqual(sidebarShots({ count: 4, thumbs: ['/t1'] }), { count: 4, thumbs: ['/t1'], full: ['/t1'] });
    assert.equal(sidebarShots({ count: 0, thumbs: [] }), null);
    assert.equal(sidebarShots(null), null);
});

test('sidebarShotSlots — a slot per thumbnail (its own full copy when listed) + "+N" only when the viewer has more', () => {
    // Steam: thumbnail copies, the full list in the same order → by position.
    assert.deepEqual(sidebarShotSlots({ count: 5, thumbs: ['/t/a', '/t/b'], full: ['/a', '/b', '/c', '/d', '/e'] }), [
        { thumb: '/t/a', start: 0 }, { thumb: '/t/b', start: 1 }, { more: 3, start: 2 },
    ]);
    // Ryujinx online: screen 2 failed to download → the thumbnail of screen 3 opens screen 3.
    assert.deepEqual(sidebarShotSlots({ count: 6, thumbs: ['/s1', '/s3'], full: ['/s1', null, '/s3', null, null, null] }), [
        { thumb: '/s1', start: 0 }, { thumb: '/s3', start: 2 }, { more: 4, start: 2 },
    ]);
    // Ryujinx offline: only the thumbnails on disk → no focusable "+N".
    assert.deepEqual(sidebarShotSlots({ count: 6, thumbs: ['/s1'], full: ['/s1'] }), [{ thumb: '/s1', start: 0 }]);
    assert.deepEqual(sidebarShotSlots(null), []);
});

test('sidebarDetailsLookup — a stale copy stays on screen while it is fetched again; never fetched → null + fetch', () => {
    const cache = new Map([['a', { ok: true, n: 1 }]]);
    assert.deepEqual(sidebarDetailsLookup(cache, new Set(), 'a'), { value: { ok: true, n: 1 }, fetch: false });
    assert.deepEqual(sidebarDetailsLookup(cache, new Set(['a']), 'a'), { value: { ok: true, n: 1 }, fetch: true });
    assert.deepEqual(sidebarDetailsLookup(cache, new Set(), 'b'), { value: null, fetch: true });
});
