'use strict';

// renderer/sidebar/sidebar-favorites.js — the pure parts of the Favorites strip's manual order: the draft key order laid over the stored
// list, and one move step past the hidden games.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { applyFavoriteOrder, stepFavoriteOrder } = requireRenderer('sidebar/sidebar-favorites.js');

const keysOf = (list) => list.map((e) => e.key);

test('applyFavoriteOrder — no draft → the list itself; the draft order, a pin it does not know in front, unknown keys ignored', () => {
    const list = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
    assert.equal(applyFavoriteOrder(list, null), list);
    assert.deepEqual(keysOf(applyFavoriteOrder(list, ['c', 'a', 'b'])), ['c', 'a', 'b']);
    assert.deepEqual(keysOf(applyFavoriteOrder([{ key: 'new' }, ...list], ['c', 'a', 'b', 'gone'])), ['new', 'c', 'a', 'b']);
    assert.deepEqual(keysOf(applyFavoriteOrder(list, ['b', 'b'])), ['a', 'c', 'b']);
});

test('stepFavoriteOrder — a swap with the neighbor; null at either edge / for an unknown key / without a direction', () => {
    assert.deepEqual(stepFavoriteOrder(['a', 'b', 'c'], 'a', 1), ['b', 'a', 'c']);
    assert.deepEqual(stepFavoriteOrder(['a', 'b', 'c'], 'c', -1), ['a', 'c', 'b']);
    assert.equal(stepFavoriteOrder(['a', 'b', 'c'], 'a', -1), null);
    assert.equal(stepFavoriteOrder(['a', 'b', 'c'], 'c', 1), null);
    assert.equal(stepFavoriteOrder(['a', 'b'], 'x', 1), null);
    assert.equal(stepFavoriteOrder(['a', 'b'], 'a', 0), null);
});

test('stepFavoriteOrder — a hidden game is jumped over and keeps its slot; only hidden ones beyond → the edge', () => {
    const hidden = new Set(['h']);
    assert.deepEqual(stepFavoriteOrder(['a', 'h', 'b'], 'a', 1, hidden), ['b', 'h', 'a']);
    assert.deepEqual(stepFavoriteOrder(['a', 'h', 'b'], 'b', -1, hidden), ['b', 'h', 'a']);
    assert.equal(stepFavoriteOrder(['a', 'b', 'h'], 'b', 1, hidden), null);
});
