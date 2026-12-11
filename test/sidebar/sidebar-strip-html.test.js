'use strict';

// renderer/sidebar/sidebar-strip-html.js — the game strips' HTML: the entry → launcher mapping (the "<launcher> open" button), the
// selected game's "last played".

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { gameLauncherIdOf, sbGameInfoHtml } = requireRenderer('sidebar/sidebar-strip-html.js');
const { tr } = requireRenderer('i18n/i18n.js');

test('gameLauncherIdOf — the kind is the launcher id; custom → params.launcherId', () => {
    assert.equal(gameLauncherIdOf({ kind: 'steam' }), 'steam');
    assert.equal(gameLauncherIdOf({ kind: 'pcsx2' }), 'pcsx2');
    assert.equal(gameLauncherIdOf({ kind: 'custom', params: { launcherId: 'custom-citron' } }), 'custom-citron');
    assert.equal(gameLauncherIdOf({ kind: 'custom', params: {} }), null);
    assert.equal(gameLauncherIdOf(null), null);
});

test('sbGameInfoHtml — the entry\'s time is "last played", unless it is only its place in the list (`timeEstimated`)', () => {
    const tile = (extra) => ({ type: 'game', entry: { key: 'retroarch:S:x', kind: 'retroarch', name: 'X', params: { system: 'S', path: '/x' }, ...extra } });
    const hasLastPlayed = (t) => sbGameInfoHtml(t, { zone: 'strip', action: 0 }).includes(tr('sidebar.lastPlayed'));
    assert.equal(hasLastPlayed(tile({ lastLaunchedAt: '2026-02-21T17:16:27.000Z' })), true);
    assert.equal(hasLastPlayed(tile({ lastLaunchedAt: '1970-01-01T00:00:00.002Z', timeEstimated: true })), false);
});
