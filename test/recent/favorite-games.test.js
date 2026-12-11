'use strict';

// lib/recent/favorite-games.js — the pinned favorites (`favoriteGames`): pin / unpin, the payload filtering, the manual order.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createFavoriteGames, cleanGameEntry, mergeFavoriteGames, MAX_FAVORITE_GAMES } = require('../../lib/recent/favorite-games.js');

function fakeConfig(initial = {}, { failSet = false } = {}) {
    const store = JSON.parse(JSON.stringify(initial));
    let sets = 0;
    return {
        store,
        get sets() { return sets; },
        get: (key, fallback) => (key in store ? store[key] : fallback),
        set: (key, val) => {
            if (failSet) throw new Error('disk full');
            sets++;
            store[key] = val;
        },
    };
}

test('toggleFavoriteGame — pin (to the front) + unpin, getFavoriteGames filters out the key-less', () => {
    const config = fakeConfig({ favoriteGames: [{ key: 'a', name: 'A' }, { bad: 1 }] });
    const u = createFavoriteGames({ config });

    assert.deepEqual(u.getFavoriteGames().map((f) => f.key), ['a']); // the one without a key is filtered out

    const r1 = u.toggleFavoriteGame({ key: 'steam-game-620', name: 'Portal 2', cover: '/c.png', kind: 'steam', params: { appid: '620' } });
    assert.equal(r1.favorited, true);
    assert.deepEqual(r1.list.map((f) => f.key), ['steam-game-620', 'a']); // the new one to the front
    assert.equal(config.store.favoriteGames[0].cover, '/c.png');

    const r2 = u.toggleFavoriteGame({ key: 'steam-game-620' });
    assert.equal(r2.favorited, false);
    assert.deepEqual(r2.list.map((f) => f.key), ['a']);
});

test('toggleFavoriteGame — no key → no-op', () => {
    const config = fakeConfig({});
    const u = createFavoriteGames({ config });
    assert.deepEqual(u.toggleFavoriteGame({ name: 'x' }), { favorited: false, list: [] });
    assert.equal(config.store.favoriteGames, undefined);
});

// A favorite coming from the renderer goes into the config filtered by type + size.
test('toggleFavoriteGame — non-string / too long key: no-op; params keeps only primitive values', () => {
    const u = createFavoriteGames({ config: fakeConfig({}) });
    assert.equal(u.toggleFavoriteGame({ key: { evil: true } }).favorited, false);
    assert.equal(u.toggleFavoriteGame({ key: 'x'.repeat(301) }).favorited, false);
    const r = u.toggleFavoriteGame({
        key: 'melonds-game-A2SE', name: 42, cover: ['not a string'], kind: 'melonds',
        params: { path: '/r/a.nds', gamecode: 'A2SE', archiveEntry: null, n: 1, nested: { x: 1 }, fn: [1] },
    });
    assert.equal(r.favorited, true);
    assert.deepEqual(r.list[0], {
        key: 'melonds-game-A2SE', name: 'melonds-game-A2SE', cover: null, kind: 'melonds',
        params: { path: '/r/a.nds', gamecode: 'A2SE', archiveEntry: null, n: 1 },
    });
});

test('cleanGameEntry — no usable key → null', () => {
    assert.equal(cleanGameEntry(null), null);
    assert.equal(cleanGameEntry({ key: '' }), null);
    assert.equal(cleanGameEntry({ key: 'k' }).name, 'k');
});

test('setFavoriteOrder — reorders the stored entries (fields kept), validates the keys; an unchanged order is not written', () => {
    const config = fakeConfig({ favoriteGames: [{ key: 'a', name: 'A', kind: 'steam' }, { key: 'b', name: 'B' }, { key: 'c', name: 'C' }] });
    const u = createFavoriteGames({ config });
    const r = u.setFavoriteOrder(['c', 42, { evil: 1 }, 'a', 'b']);
    assert.equal(r.ok, true);
    assert.deepEqual(r.list.map((e) => e.key), ['c', 'a', 'b']);
    assert.deepEqual(config.store.favoriteGames.map((e) => e.key), ['c', 'a', 'b']);
    assert.equal(config.store.favoriteGames[1].kind, 'steam');
    assert.equal(config.sets, 1);
    assert.deepEqual(u.setFavoriteOrder(['c', 'a', 'b']).list.map((e) => e.key), ['c', 'a', 'b']);
    assert.equal(config.sets, 1); // same order → no write
    assert.deepEqual(u.setFavoriteOrder('not an array').list.map((e) => e.key), ['c', 'a', 'b']);
    assert.equal(config.sets, 1);
});

test('setFavoriteOrder — a failed write: ok false + the stored (old) order', () => {
    const logs = [];
    const config = fakeConfig({ favoriteGames: [{ key: 'a' }, { key: 'b' }] }, { failSet: true });
    const u = createFavoriteGames({ config, log: (m) => logs.push(m) });
    const r = u.setFavoriteOrder(['b', 'a']);
    assert.equal(r.ok, false);
    assert.deepEqual(r.list.map((e) => e.key), ['a', 'b']);
    assert.match(logs[0], /order save failed: disk full/);
});

test('mergeFavoriteGames — the local pins keep their order, the new imported ones follow, a pin already here is not doubled', () => {
    const local = [{ key: 'a', name: 'A' }, { key: 'b', name: 'B' }];
    const merged = mergeFavoriteGames(local, [{ key: 'b', name: 'B elsewhere' }, { key: 'c', name: 'C' }, { key: 'c', name: 'C again' }]);
    assert.deepEqual(merged.map((e) => e.key), ['a', 'b', 'c']);
    assert.equal(merged[1].name, 'B', 'the local entry wins');
    assert.equal(merged[2].name, 'C');
});

test('mergeFavoriteGames — imported entries are file data: cleaned, a keyless one dropped; the cap holds', () => {
    const merged = mergeFavoriteGames([], [{ key: 'x', name: 'X', params: { ok: 1, bad: { deep: true } }, evil: 'drop' }, { name: 'no key' }, null, 7]);
    assert.deepEqual(merged, [{ key: 'x', name: 'X', cover: null, kind: null, params: { ok: 1 } }]);
    const many = Array.from({ length: MAX_FAVORITE_GAMES + 5 }, (_, i) => ({ key: `k${i}` }));
    assert.equal(mergeFavoriteGames([{ key: 'own' }], many).length, MAX_FAVORITE_GAMES);
    assert.equal(mergeFavoriteGames([{ key: 'own' }], many)[0].key, 'own', 'the local pins are kept first at the cap');
});
