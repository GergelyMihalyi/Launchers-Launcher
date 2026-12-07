'use strict';

// renderer/games-panel/games-panel-collections.js — the pure helpers: the collection ids, the Games panel chips, the details row's names
// and the checklist rows.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const {
    isGameCollectionId, collectionChipIds, collectionNamesOf, collectionsListRows, NEW_COLLECTION_ROW,
} = requireRenderer('games-panel/games-panel-collections.js');

const LIST = [
    { id: 'collection-a', name: 'Kanapé co-op', icon: 'users', games: [{ key: 'steam-game-1' }, { key: 'heroic-game-h' }] },
    { id: 'collection-b', name: 'Üres', icon: 'folder', games: [] },
    { id: 'collection-c', name: 'Gyerekeknek', icon: 'smile', games: [{ key: 'steam-game-1' }] },
];

test('isGameCollectionId — only the collection-… ids', () => {
    assert.equal(isGameCollectionId('collection-a'), true);
    for (const id of ['section-a', 'fav', 'steam', '', null, undefined]) assert.equal(isGameCollectionId(id), false, String(id));
});

test('collectionChipIds — the non-empty collections, in their order', () => {
    assert.deepEqual(collectionChipIds(LIST), ['collection-a', 'collection-c']);
    assert.deepEqual(collectionChipIds(null), []);
});

test('collectionNamesOf — the collections holding a game', () => {
    assert.deepEqual(collectionNamesOf(LIST, 'steam-game-1'), ['Kanapé co-op', 'Gyerekeknek']);
    assert.deepEqual(collectionNamesOf(LIST, 'nope'), []);
});

test('collectionsListRows — every collection with its in / out mark, "＋ New collection" last', () => {
    assert.deepEqual(collectionsListRows(LIST, 'heroic-game-h').map((r) => [r.id, r.on]), [
        ['collection-a', true], ['collection-b', false], ['collection-c', false], [NEW_COLLECTION_ROW, false],
    ]);
    assert.deepEqual(collectionsListRows([], 'x').map((r) => r.id), [NEW_COLLECTION_ROW]);
});
