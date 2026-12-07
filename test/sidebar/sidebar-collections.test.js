'use strict';

// renderer/sidebar/sidebar-collections.js — a game collection's strip: its games (a hidden one left out) + "All games".

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { sidebarCollectionTiles } = requireRenderer('sidebar/sidebar-collections.js');

test('sidebarCollectionTiles — the collection\'s games, hidden ones left out, "All games" last; a missing collection = only "All games"', () => {
    const col = { id: 'collection-a', name: 'A', games: [{ key: 'a', name: 'A' }, { key: 'b', name: 'B' }, { key: 'c', name: 'C' }] };
    const keys = (tiles) => tiles.map((t) => (t.type === 'game' ? t.entry.key : t.type));
    assert.deepEqual(keys(sidebarCollectionTiles(col)), ['a', 'b', 'c', 'all']);
    assert.deepEqual(keys(sidebarCollectionTiles(col, new Set(['b']))), ['a', 'c', 'all']);
    assert.deepEqual(keys(sidebarCollectionTiles(null)), ['all']);
});
