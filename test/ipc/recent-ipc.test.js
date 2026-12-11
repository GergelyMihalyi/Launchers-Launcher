'use strict';

// lib/ipc/recent-ipc.js — favorites / Continue / "recently played" / statistics / launch options.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { withTempHome, writeFile } = require('../helpers/fs.js');
const { fakeIpcMain } = require('../helpers/ipc.js');
const { registerRecentIpc } = require('../../lib/ipc/recent-ipc.js');
const { MAX_RECENT } = require('../../lib/recent/recent-games.js');

function registered({ recent = [], usageMap = {} } = {}) {
    const ipcMain = fakeIpcMain();
    const calls = [];
    let favorites = [{ source: 'steam', id: '620', name: 'Portal 2', cover: null }];
    const h = registerRecentIpc({
        ipcMain,
        config: { get: (k, d) => (k === 'usage' ? usageMap : d) },
        log: () => {},
        safeList: async (label, fn) => ({ ok: true, items: await fn() }),
        recentGamesMerge: { combinedRecentGames: async (n) => recent.slice(0, n) },
        usage: {
            getFavoriteGames: () => favorites,
            toggleFavoriteGame: (entry) => { favorites = [...favorites, entry]; return { favorite: true, list: favorites }; },
            setFavoriteOrder: (keys) => { calls.push(['order', keys]); return { ok: true, list: [...favorites].reverse() }; },
        },
        recentCovers: {
            withResolvedAllCovers: (list) => list.map((g) => ({ ...g, resolved: true })),
            ensureAllFavoriteCovers: () => calls.push('ensure-covers'),
        },
        getActiveLaunchers: () => [],
        findInstalledSteamGames: () => [],
        defaultSteamRoot: () => '/steam',
        findInstalledHeroicGames: () => [],
        heroicConfigRoot: () => '/heroic',
    });
    return { ipcMain, calls, h };
}

test('registerRecentIpc — the favorites/Continue/statistics/launch option channels', () => {
    const { ipcMain } = registered();
    assert.deepEqual(ipcMain.channels().sort(), [
        'get-continue-games', 'get-favorite-games', 'get-game-launch-option', 'get-games-sort-stats', 'get-usage-stats', 'note-games-seen',
        'set-favorite-order', 'set-game-launch-option', 'toggle-favorite-game',
    ]);
});

test('favorites: resolved cover + downloading the missing ones, the toggle gives the new list', () => {
    const { ipcMain, calls } = registered();
    assert.equal(ipcMain.invoke('get-favorite-games')[0].resolved, true);
    const res = ipcMain.invoke('toggle-favorite-game', { source: 'heroic', id: 'Hades', name: 'Hades' });
    assert.equal(res.favorite, true);
    assert.equal(res.list.length, 2);
    assert.ok(res.list.every((g) => g.resolved));
    assert.deepEqual(calls, ['ensure-covers', 'ensure-covers']);
});

test('set-favorite-order — the keys go through, the answer\'s list gets the covers too', () => {
    const { ipcMain, calls } = registered();
    const res = ipcMain.invoke('set-favorite-order', ['b', 'a']);
    assert.equal(res.ok, true);
    assert.ok(res.list.every((g) => g.resolved));
    assert.deepEqual(calls, [['order', ['b', 'a']], 'ensure-covers']);
});

test('get-continue-games — the combined list, with manual cover override', async () => {
    await withTempHome(async (home) => {
        const pcsx2 = writeFile(path.join(home, 'Pictures', 'launchers-launcher', 'covers'), 'pcsx2/SCUS-97472.png', 'x');
        const recent = Array.from({ length: MAX_RECENT + 4 }, (_, i) => ({ key: i ? `x-${i}` : 'pcsx2-game-SCUS-97472', cover: null }));
        const { h } = registered({ recent });
        const list = await h.getContinueGames();
        assert.equal(MAX_RECENT, 12); // the strip's length (user decision 2026-12-08)
        assert.equal(list.length, MAX_RECENT);
        assert.equal(list[0].cover, pcsx2);
    });
});

test('get-games-sort-stats — only game-level, measurable usage entries, in ms', async () => {
    const { h } = registered({
        usageMap: {
            steam: { count: 3, lastLaunchedAt: '2026-01-01T00:00:00.000Z', totalMs: 5 },
            'steam-game-620': { count: 1, lastLaunchedAt: '2026-01-02T00:00:00.000Z', totalMs: 60000 },
            'ryujinx-game-x': { count: 1, totalMs: 1000 },
            'pcsx2-game-y': { count: 0 },
        },
    });
    const res = await h.getGamesSortStats();
    assert.equal(res.ok, true);
    assert.deepEqual(res.items, {
        'steam-game-620': { at: Date.parse('2026-01-02T00:00:00.000Z'), totalMs: 60000, added: 0 },
        'ryujinx-game-x': { at: 0, totalMs: 1000, added: 0 },
    });
});

