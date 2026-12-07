'use strict';

// lib/ipc/game-collections-ipc.js — the game-collection channels: covers filled like the favorites', a push after every successful change,
// none after a rejected one.

const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeIpcMain, fakeLog } = require('../helpers/ipc.js');
const { registerGameCollectionsIpc } = require('../../lib/ipc/game-collections-ipc.js');

function registered(initial = []) {
    const ipcMain = fakeIpcMain();
    const data = { gameCollections: initial };
    const pushes = [];
    const ensured = [];
    registerGameCollectionsIpc({
        ipcMain,
        config: { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; } },
        log: fakeLog(),
        sendToRenderer: (ch, payload) => pushes.push([ch, payload]),
        recentCovers: {
            withResolvedAllCovers: (list) => list.map((g) => ({ ...g, cover: g.cover || `/resolved/${g.key}.png` })),
            ensureAllFavoriteCovers: (list) => ensured.push(list.map((g) => g.key)),
        },
    });
    return { ipcMain, data, pushes, ensured };
}

const GAME = { key: 'retroarch:SNES:Zelda', name: 'Zelda', cover: null, kind: 'retroarch', params: { system: 'SNES', path: '/r/z.sfc' } };

test('registerGameCollectionsIpc — its four channels', () => {
    assert.deepEqual(registered().ipcMain.channels(), [
        'get-game-collections', 'remove-game-collection', 'save-game-collection', 'toggle-game-in-collection',
    ]);
});

test('get-game-collections — the covers resolved (never written back), the missing ones queued for download', () => {
    const { ipcMain, data, ensured } = registered([{ id: 'collection-a', name: 'A', icon: 'star', games: [GAME] }]);
    const list = ipcMain.invoke('get-game-collections');
    assert.equal(list[0].games[0].cover, '/resolved/retroarch:SNES:Zelda.png');
    assert.equal(data.gameCollections[0].games[0].cover, null);
    assert.deepEqual(ensured, [['retroarch:SNES:Zelda']]);
});

test('save / toggle / remove — the answer and the push carry the fresh list with covers', () => {
    const { ipcMain, data, pushes } = registered();
    const created = ipcMain.invoke('save-game-collection', { name: 'Retró', icon: 'trophy', game: GAME });
    assert.equal(created.ok, true);
    assert.match(created.id, /^collection-[a-z0-9]+$/);
    assert.equal(created.collections[0].games[0].cover, '/resolved/retroarch:SNES:Zelda.png');
    assert.deepEqual(pushes.map(([ch]) => ch), ['game-collections-changed']);
    assert.deepEqual(pushes[0][1], created.collections);
    const out = ipcMain.invoke('toggle-game-in-collection', { id: created.id, entry: GAME });
    assert.deepEqual([out.ok, out.added, out.collections[0].games.length], [true, false, 0]);
    assert.deepEqual(ipcMain.invoke('remove-game-collection', created.id).collections, []);
    assert.deepEqual(data.gameCollections, []);
    assert.equal(pushes.length, 3);
});

test('a rejected change answers the unchanged list and sends no push', () => {
    const { ipcMain, pushes } = registered([{ id: 'collection-a', name: 'A', icon: 'star', games: [] }]);
    const res = ipcMain.invoke('toggle-game-in-collection', { id: 'collection-zzz', entry: GAME });
    assert.deepEqual([res.ok, res.error, res.collections.length], [false, 'missing', 1]);
    assert.equal(ipcMain.invoke('save-game-collection', { name: '' }).ok, false);
    assert.deepEqual(pushes, []);
});

test('registerGameCollectionsIpc — a missing dependency throws at construction', () => {
    assert.throws(() => registerGameCollectionsIpc({ ipcMain: fakeIpcMain(), config: {}, log: () => {}, sendToRenderer: () => {} }),
        /missing deps: recentCovers/);
});
