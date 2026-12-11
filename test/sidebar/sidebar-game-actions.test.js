'use strict';

// renderer/sidebar/sidebar-game-actions.js — the selected game's buttons + screenshots focus zone, shared by the classic strip and the game
// page: ◀▶ over the buttons and past them into the thumbnails (a held repeat does not cross), the clamp after the tile changed.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { clampGameZone, gameZoneHint, stepGameZone } = requireRenderer('sidebar/sidebar-game-actions.js');
const { sbDetailsCache } = requireRenderer('sidebar/sidebar-game-details.js');
const { setLaunchers } = requireRenderer('state.js');

const KEY = 'steam-game-7';
const tile = { type: 'game', entry: { key: KEY, kind: 'steam', name: 'Ashen Frontier', params: { appid: '7' } } };
setLaunchers([{ id: 'steam', name: 'Steam' }]); // → two buttons: "Launch game" + "Steam open"
// two thumbnails + "+3" (the viewer has more than the thumbnails) → three screenshot slots
sbDetailsCache.set(KEY, { ok: true, metadata: { screenshots: { count: 5, thumbs: ['/s/a.jpg', '/s/b.jpg'], full: ['/a', '/b', '/c', '/d', '/e'] } } });

test('stepGameZone — the buttons, then past the last one the thumbnails; the ends block, ◀ from the first thumbnail = the last button', () => {
    const st = { zone: 'actions', action: 0, shot: 0 };
    assert.equal(stepGameZone(st, tile, -1), null);
    assert.equal(stepGameZone(st, tile, 1), true);
    assert.deepEqual(st, { zone: 'actions', action: 1, shot: 0 });
    assert.equal(stepGameZone(st, tile, 1), true);
    assert.deepEqual(st, { zone: 'shots', action: 1, shot: 0 });
    assert.equal(stepGameZone(st, tile, 1), true);
    assert.equal(stepGameZone(st, tile, 1), true);
    assert.equal(stepGameZone(st, tile, 1), null, 'past "+3"');
    assert.equal(st.shot, 2);
    st.shot = 0;
    assert.equal(stepGameZone(st, tile, -1, true), null, 'a held ◀ stops at the first thumbnail');
    assert.equal(stepGameZone(st, tile, -1), true);
    assert.deepEqual(st, { zone: 'actions', action: 1, shot: 0 });
    assert.equal(stepGameZone(st, tile, 1, true), null, 'a held ▶ stops at the last button');
    assert.equal(stepGameZone(st, tile, 0), null);
});

test('clampGameZone — the indexes kept in range, the thumbnails gone → the buttons, no buttons → false', () => {
    const st = { zone: 'shots', action: 5, shot: 9 };
    assert.equal(clampGameZone(st, tile), true);
    assert.deepEqual(st, { zone: 'shots', action: 1, shot: 2 });
    const noShots = { type: 'game', entry: { key: 'steam-game-8', kind: 'steam', name: 'B' } };
    assert.equal(clampGameZone(st, noShots), true);
    assert.deepEqual(st, { zone: 'actions', action: 0, shot: 2 });
    assert.equal(clampGameZone(st, { type: 'all' }), false);
});

test('gameZoneHint — ✕ zooms on a thumbnail, selects on a button', () => {
    assert.deepEqual(gameZoneHint({ zone: 'shots', action: 0, shot: 0 }), ['confirm', 'sidebar.hintZoom']);
    assert.deepEqual(gameZoneHint({ zone: 'actions', action: 0, shot: 0 }), ['confirm', 'sidebar.hintSelect']);
});
