'use strict';

// lib/recent/games-first-seen.js — "NEW" badge + "recently added".

const test = require('node:test');
const assert = require('node:assert/strict');
const { createGamesFirstSeen, NEW_DAYS, BASELINE_MS, MAX_ENTRIES } = require('../../lib/recent/games-first-seen.js');

const DAY = 24 * 60 * 60 * 1000;

function setup(startMs = 1_000_000_000_000) {
    const store = {};
    let t = startMs;
    const fs = createGamesFirstSeen({
        get: (k, d) => (k in store ? structuredClone(store[k]) : d),
        set: (k, v) => { store[k] = structuredClone(v); },
    }, () => t);
    return { fs, store, advance: (ms) => { t += ms; }, now: () => t };
}

test('a game seen in the first (baseline) window is not new (0); a later one is, for 7 days', () => {
    const { fs, store, advance } = setup();
    assert.deepEqual(fs.noteSeen(['a', 'b']).newKeys, []);
    assert.deepEqual(store.gamesFirstSeen, { a: 0, b: 0 });
    advance(BASELINE_MS + 1000);
    assert.deepEqual(fs.noteSeen(['a', 'b', 'c']).newKeys, ['c']);
    assert.ok(store.gamesFirstSeen.c > 0);
    advance((NEW_DAYS - 1) * DAY);
    assert.deepEqual(fs.noteSeen(['c']).newKeys, ['c']);
    advance(2 * DAY);
    assert.deepEqual(fs.noteSeen(['c']).newKeys, []); // the 7 days have passed
});

test('a launched game is no longer new (usage.count > 0)', () => {
    const { fs, advance } = setup();
    fs.noteSeen(['a']);
    advance(BASELINE_MS + 1000);
    assert.deepEqual(fs.noteSeen(['x'], {}).newKeys, ['x']);
    assert.deepEqual(fs.noteSeen(['x'], { x: { count: 1 } }).newKeys, []);
});

test('invalid keys are dropped; the registry is size-limited (the oldest ts > 0 not in the list drops out)', () => {
    const { fs, store, advance } = setup();
    fs.noteSeen(['base']);
    advance(BASELINE_MS + 1000);
    fs.noteSeen(['', 5, null, 'ok']);
    assert.deepEqual(Object.keys(store.gamesFirstSeen).sort(), ['base', 'ok']);
    const many = Array.from({ length: 5100 }, (_, i) => `k${i}`);
    for (let i = 0; i < many.length; i += 500) { advance(1000); fs.noteSeen(many.slice(i, i + 500)); }
    assert.ok(Object.keys(store.gamesFirstSeen).length <= 5000);
    assert.equal(store.gamesFirstSeen.base, 0); // the baseline (0) entry stays
});

test('more baseline games than the cap: a new game still gets the badge, and an unchanged list writes nothing', () => {
    let writes = 0;
    const store = {};
    let t = 1_000_000_000_000;
    const fs = createGamesFirstSeen({
        get: (k, d) => (k in store ? structuredClone(store[k]) : d),
        set: (k, v) => { writes += 1; store[k] = structuredClone(v); },
    }, () => t);
    const library = Array.from({ length: MAX_ENTRIES + 200 }, (_, i) => `g${i}`);
    fs.noteSeen(library);
    t += BASELINE_MS + 1000;
    assert.deepEqual(fs.noteSeen([...library, 'fresh']).newKeys, ['fresh'], 'not dropped in the call that added it');
    assert.equal(Object.keys(store.gamesFirstSeen).length, MAX_ENTRIES + 201);
    writes = 0;
    assert.deepEqual(fs.noteSeen([...library, 'fresh']).newKeys, ['fresh']);
    assert.equal(writes, 0, 'nothing new, nothing dropped: no config write');
});

test('over the cap: the keys not in the list go, oldest first, the baseline 0s last', () => {
    const { fs, store, advance } = setup();
    fs.noteSeen(['base']);
    advance(BASELINE_MS + 1000);
    const old = Array.from({ length: MAX_ENTRIES - 1 }, (_, i) => `old${i}`);
    fs.noteSeen(old);
    advance(1000);
    fs.noteSeen(['n1', 'n2', 'n3']);
    const kept = store.gamesFirstSeen;
    assert.equal(Object.keys(kept).length, MAX_ENTRIES);
    for (const k of ['n1', 'n2', 'n3', 'base']) assert.ok(k in kept, k);
});
