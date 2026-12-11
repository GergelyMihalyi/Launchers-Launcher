'use strict';

// lib/games/game-collections.js — the user's game collections (`gameCollections` config key): validation of the stored list, create /
// rename / delete, a game in / out, the limits.

const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeLog } = require('../helpers/ipc.js');
const {
    createGameCollections, normalizeCollections, mergeCollections, newCollectionId, COLLECTIONS_MAX, COLLECTION_GAMES_MAX,
    DEFAULT_COLLECTION_ICON,
} = require('../../lib/games/game-collections.js');

function memConfig(initial = {}) {
    const data = { ...initial };
    return { data, get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; } };
}

const PORTAL = { key: 'steam-game-620', name: 'Portal 2', cover: '/c/620.jpg', kind: 'steam', params: { appid: '620' } };
const HADES = { key: 'heroic-game-hades', name: 'Hades', cover: null, kind: 'heroic', params: { appName: 'hades', runner: 'gog' } };

test('normalizeCollections — bad ids / blank names / repeats dropped, unknown icon → default, games deduplicated', () => {
    const list = normalizeCollections([
        { id: 'collection-a', name: '  Kanapé co-op  ', icon: 'users', games: [PORTAL, PORTAL, { key: '' }, null, HADES] },
        { id: 'collection-a', name: 'Duplicate', icon: 'star', games: [] },
        { id: 'section-x', name: 'Not a collection', icon: 'star', games: [] },
        { id: 'collection-b', name: '   ', icon: 'star', games: [] },
        { id: 'collection-c', name: 'Gyerekeknek', icon: 'nope', games: 'x' },
        'junk',
    ]);
    assert.deepEqual(list.map((c) => [c.id, c.name, c.icon, c.games.map((g) => g.key)]), [
        ['collection-a', 'Kanapé co-op', 'users', ['steam-game-620', 'heroic-game-hades']],
        ['collection-c', 'Gyerekeknek', DEFAULT_COLLECTION_ICON, []],
    ]);
    assert.deepEqual(normalizeCollections('nope'), []);
});

test('normalizeCollections — at most COLLECTIONS_MAX collections and COLLECTION_GAMES_MAX games each', () => {
    const games = Array.from({ length: COLLECTION_GAMES_MAX + 5 }, (_, i) => ({ ...PORTAL, key: `steam-game-${i}` }));
    const raw = Array.from({ length: COLLECTIONS_MAX + 3 }, (_, i) => ({ id: `collection-${i}`, name: `C${i}`, icon: 'star', games }));
    const list = normalizeCollections(raw);
    assert.equal(list.length, COLLECTIONS_MAX);
    assert.equal(list[0].games.length, COLLECTION_GAMES_MAX);
});

test('newCollectionId — base36 time, +n on a clash', () => {
    assert.equal(newCollectionId([], 35), 'collection-z');
    assert.equal(newCollectionId([{ id: 'collection-z' }], 35), 'collection-10');
});

test('save — create (with its first game), rename keeps the games, a blank name / unknown id is rejected', () => {
    const config = memConfig();
    const store = createGameCollections({ config, log: fakeLog(), now: () => 36 });
    const created = store.save({ name: ' Kanapé co-op ', icon: 'users', game: { ...PORTAL, extra: 'dropped', params: { appid: '620', deep: { x: 1 } } } });
    assert.equal(created.ok, true);
    assert.equal(created.id, 'collection-10');
    assert.deepEqual(config.data.gameCollections, [{
        id: 'collection-10', name: 'Kanapé co-op', icon: 'users',
        games: [{ key: 'steam-game-620', name: 'Portal 2', cover: '/c/620.jpg', kind: 'steam', params: { appid: '620' } }],
    }]);
    const renamed = store.save({ id: 'collection-10', name: 'Couch', icon: 'bogus' });
    assert.equal(renamed.ok, true);
    assert.deepEqual(renamed.collections.map((c) => [c.name, c.icon, c.games.length]), [['Couch', DEFAULT_COLLECTION_ICON, 1]]);
    assert.equal(store.save({ name: '   ' }).error, 'invalid');
    assert.equal(store.save({ id: 'collection-nope', name: 'X' }).error, 'missing');
    // a create without a game is an empty collection; the default icon when none is given
    const empty = store.save({ name: 'Gyerekeknek' });
    assert.deepEqual(empty.collections.find((c) => c.id === empty.id), { id: empty.id, name: 'Gyerekeknek', icon: DEFAULT_COLLECTION_ICON, games: [] });
});

test('save — at COLLECTIONS_MAX a create is refused with the limit', () => {
    const full = Array.from({ length: COLLECTIONS_MAX }, (_, i) => ({ id: `collection-${i}`, name: `C${i}`, icon: 'star', games: [] }));
    const config = memConfig({ gameCollections: full });
    const res = createGameCollections({ config, log: fakeLog() }).save({ name: 'One more' });
    assert.deepEqual([res.ok, res.error, res.max, res.collections.length], [false, 'limit', COLLECTIONS_MAX, COLLECTIONS_MAX]);
});

test('toggleGame — in at the front, out again; an unknown collection / a keyless entry is rejected', () => {
    const config = memConfig({ gameCollections: [{ id: 'collection-a', name: 'A', icon: 'star', games: [HADES] }] });
    const store = createGameCollections({ config, log: fakeLog() });
    const added = store.toggleGame({ id: 'collection-a', entry: PORTAL });
    assert.deepEqual([added.ok, added.added], [true, true]);
    assert.deepEqual(config.data.gameCollections[0].games.map((g) => g.key), ['steam-game-620', 'heroic-game-hades']);
    const removed = store.toggleGame({ id: 'collection-a', entry: { key: 'steam-game-620' } });
    assert.deepEqual([removed.ok, removed.added], [true, false]);
    assert.deepEqual(config.data.gameCollections[0].games.map((g) => g.key), ['heroic-game-hades']);
    assert.equal(store.toggleGame({ id: 'collection-x', entry: PORTAL }).error, 'missing');
    assert.equal(store.toggleGame({ id: 'collection-a', entry: { name: 'no key' } }).error, 'invalid');
    assert.equal(store.toggleGame(null).ok, false);
});

test('toggleGame — a full collection refuses a new game, but still lets one out', () => {
    const games = Array.from({ length: COLLECTION_GAMES_MAX }, (_, i) => ({ ...PORTAL, key: `steam-game-${i}` }));
    const config = memConfig({ gameCollections: [{ id: 'collection-a', name: 'A', icon: 'star', games }] });
    const store = createGameCollections({ config, log: fakeLog() });
    const res = store.toggleGame({ id: 'collection-a', entry: HADES });
    assert.deepEqual([res.ok, res.error, res.max], [false, 'full', COLLECTION_GAMES_MAX]);
    assert.equal(store.toggleGame({ id: 'collection-a', entry: { key: 'steam-game-3' } }).ok, true);
});

test('remove — only the list goes; a failed write answers the old list and logs an error', () => {
    const config = memConfig({ gameCollections: [{ id: 'collection-a', name: 'A', icon: 'star', games: [PORTAL] }] });
    const log = fakeLog();
    const store = createGameCollections({ config, log });
    assert.equal(store.remove('collection-x').error, 'missing');
    config.set = () => { throw new Error('disk full'); };
    const failed = store.remove('collection-a');
    assert.deepEqual([failed.ok, failed.error, failed.collections.length], [false, 'save-failed', 1]);
    assert.ok(log.lines.some((l) => l.startsWith('ERROR Game collection save failed (remove)') && l.includes('disk full')), log.lines.join('\n'));
    config.set = (k, v) => { config.data[k] = v; };
    assert.deepEqual(store.remove('collection-a'), { ok: true, collections: [] });
});

test('mergeCollections — same id or same name (case ignored) = one collection: the local games first, the new imported ones after', () => {
    const local = [
        { id: 'collection-a', name: 'Retro', icon: 'star', games: [{ key: 'g1', name: 'G1' }] },
        { id: 'collection-b', name: 'Party', icon: 'folder', games: [{ key: 'p1', name: 'P1' }] },
    ];
    const imported = [
        { id: 'collection-a', name: 'Renamed there', icon: 'trophy', games: [{ key: 'g1', name: 'G1 there' }, { key: 'g2', name: 'G2' }] },
        { id: 'collection-zz', name: 'party', icon: 'star', games: [{ key: 'p2', name: 'P2' }] },
        { id: 'collection-c', name: 'New one', icon: 'star', games: [{ key: 'n1', name: 'N1' }] },
    ];
    const merged = mergeCollections(local, imported);
    assert.deepEqual(merged.map((c) => [c.id, c.name, c.icon, c.games.map((g) => g.key)]), [
        ['collection-a', 'Retro', 'star', ['g1', 'g2']],
        ['collection-b', 'Party', 'folder', ['p1', 'p2']],
        ['collection-c', 'New one', 'star', ['n1']],
    ]);
    assert.equal(merged[0].games[0].name, 'G1', 'the local entry wins');
    assert.equal(local[0].games.length, 1, 'the local list is not mutated');
});

test('mergeCollections — the caps hold (collections and games), a bad imported collection or game is dropped', () => {
    const local = Array.from({ length: COLLECTIONS_MAX }, (_, i) => ({ id: `collection-l${i}`, name: `L${i}`, icon: 'star', games: [] }));
    assert.equal(mergeCollections(local, [{ id: 'collection-new', name: 'New', icon: 'star', games: [] }]).length, COLLECTIONS_MAX);
    const full = [{ id: 'collection-a', name: 'A', icon: 'star', games: Array.from({ length: COLLECTION_GAMES_MAX }, (_, i) => ({ key: `g${i}` })) }];
    const more = [{ id: 'collection-a', name: 'A', icon: 'star', games: [{ key: 'extra' }] }];
    assert.equal(mergeCollections(full, more)[0].games.length, COLLECTION_GAMES_MAX);
    const bad = [{ id: '../x', name: 'Bad', games: [] }, { id: 'collection-ok', name: 'Ok', icon: 'nope', games: [{ key: 'k', evil: 1 }, { nokey: 1 }] }];
    assert.deepEqual(mergeCollections([], bad), [
        { id: 'collection-ok', name: 'Ok', icon: DEFAULT_COLLECTION_ICON, games: [{ key: 'k', name: 'k', cover: null, kind: null, params: {} }] },
    ]);
});
