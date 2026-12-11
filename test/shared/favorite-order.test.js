'use strict';

// shared/favorite-order.js — the pinned favorites' order rule, the same for the stored order (main) and the move draft (renderer).
const test = require('node:test');
const assert = require('node:assert/strict');
const { orderFavoritesByKeys } = require('../../shared/favorite-order.js');

const keysOf = (list) => list.map((e) => e.key);

test('orderFavoritesByKeys — the named ones in key order, an unnamed one stays in front, unknown / repeated keys ignored', () => {
    const list = [{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'new' }];
    assert.deepEqual(keysOf(orderFavoritesByKeys(list, ['c', 'a', 'x', 'c', 'b'])), ['new', 'c', 'a', 'b']);
    assert.deepEqual(keysOf(orderFavoritesByKeys(list, [])), ['a', 'b', 'c', 'new']);
    assert.deepEqual(keysOf(orderFavoritesByKeys(list.slice(0, 3), ['b', 'b'])), ['a', 'c', 'b']);
});

test('orderFavoritesByKeys — no keys (no draft) → the list itself', () => {
    const list = [{ key: 'a' }];
    assert.equal(orderFavoritesByKeys(list, null), list);
    assert.equal(orderFavoritesByKeys(list, undefined), list);
});
