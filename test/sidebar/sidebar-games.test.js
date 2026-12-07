'use strict';

// renderer/sidebar/sidebar-games.js — the pure parts of the sidebar's games view: the strip tiles (running game first, the closing
// "All games") and the entry → launcher mapping. The details' facts: sidebar-game-details.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { sidebarGameTiles, sidebarFavoriteTiles, gameLauncherIdOf } = requireRenderer('sidebar/sidebar-games.js');

test('sidebarGameTiles — running game first, then the recent ones (no key / name dropped), "All games" last', () => {
    const recent = [{ key: 'a', name: 'A' }, { key: '', name: 'x' }, { key: 'b', name: 'B' }];
    assert.deepEqual(sidebarGameTiles(recent, null).map((t) => t.type === 'game' ? t.entry.key : t.type), ['a', 'b', 'all']);
    const withSession = sidebarGameTiles([], { name: 'Hades', cover: '/c.png', appId: 'steam' });
    assert.deepEqual(withSession, [{ type: 'resume', name: 'Hades', cover: '/c.png', launcherId: 'steam' }, { type: 'all' }]);
    assert.deepEqual(sidebarGameTiles(null, null), [{ type: 'all' }]);
});

test('sidebarGameTiles — an individually hidden game drops out of the strip', () => {
    const recent = [{ key: 'a', name: 'A' }, { key: 'b', name: 'B' }];
    assert.deepEqual(sidebarGameTiles(recent, null, new Set(['a'])).map((t) => t.type === 'game' ? t.entry.key : t.type), ['b', 'all']);
});

test('sidebarFavoriteTiles — the pinned games (a hidden one left out), no running-game tile, "All games" last', () => {
    const favs = [{ key: 'a', name: 'A' }, { key: 'b', name: 'B' }, { key: 'c' }];
    assert.deepEqual(sidebarFavoriteTiles(favs).map((t) => t.type === 'game' ? t.entry.key : t.type), ['a', 'b', 'all']);
    assert.deepEqual(sidebarFavoriteTiles(favs, new Set(['b'])).map((t) => t.type === 'game' ? t.entry.key : t.type), ['a', 'all']);
    assert.deepEqual(sidebarFavoriteTiles(null), [{ type: 'all' }]);
});

test('gameLauncherIdOf — the kind is the launcher id; custom → params.launcherId', () => {
    assert.equal(gameLauncherIdOf({ kind: 'steam' }), 'steam');
    assert.equal(gameLauncherIdOf({ kind: 'pcsx2' }), 'pcsx2');
    assert.equal(gameLauncherIdOf({ kind: 'custom', params: { launcherId: 'custom-citron' } }), 'custom-citron');
    assert.equal(gameLauncherIdOf({ kind: 'custom', params: {} }), null);
    assert.equal(gameLauncherIdOf(null), null);
});
