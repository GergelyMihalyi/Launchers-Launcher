'use strict';

// lib/recent/recent-covers.js — the "missing cover" download of the recently played strips: the persisted (launch-time) branch.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRecentCovers } = require('../../lib/recent/recent-covers.js');

function setup({ ensure }) {
    const store = { recentGames: { ryujinx: [{ key: 'ryujinx-game-a', kind: 'ryujinx', params: { titleId: 'A' }, cover: null }] } };
    const config = {
        get: (k, d) => (k in store ? structuredClone(store[k]) : d),
        patch: (k, partial) => { store[k] = { ...(store[k] || {}), ...partial }; },
    };
    const sent = [];
    const covers = createRecentCovers({
        config, log: () => {}, sendToRenderer: (ch) => sent.push(ch), prefs: { getCoverDownload: () => true }, downloadFile: async () => true,
        launchersPayload: () => [], invalidateDerivedRecent: () => {}, retroarchConfigRoot: () => '/ra', resolveRetroarchThumbnail: () => null,
        ensureRetroarchThumbnails: async () => 0, findInstalledSteamGames: { invalidate: () => {} },
        emulatorSources: {
            ryujinx: { label: 'Ryujinx', cover: { configKey: 'ryujinx', hasParams: (g) => !!g.params, ensure, resolve: () => null } },
        },
    });
    return { covers, store, sent };
}

test('persisted covers — a launch booked during the download stays; the covers land by key; the new game gets its round too', async () => {
    let release = () => {};
    const rounds = [];
    let ctx = null;
    ctx = setup({
        ensure: async (list) => {
            rounds.push(list.map((g) => g.key));
            if (rounds.length === 1) await new Promise((resolve) => { release = resolve; });
            for (const g of list) if (!g.cover) g.cover = `/covers/${g.key}.png`;
            return list.length;
        },
    });
    const { covers, store } = ctx;
    const first = covers.RECENT_COVER_FETCHERS.ryujinx();
    // a second game booked while the first download runs (lib/recent/usage.js recordRecentGame) + its fetch call
    store.recentGames.ryujinx = [{ key: 'ryujinx-game-b', kind: 'ryujinx', params: { titleId: 'B' }, cover: null }, ...store.recentGames.ryujinx];
    await covers.RECENT_COVER_FETCHERS.ryujinx();
    release();
    await first;
    assert.deepEqual(store.recentGames.ryujinx.map((g) => [g.key, g.cover]), [
        ['ryujinx-game-b', '/covers/ryujinx-game-b.png'],
        ['ryujinx-game-a', '/covers/ryujinx-game-a.png'],
    ]);
    assert.deepEqual(rounds, [['ryujinx-game-a'], ['ryujinx-game-b', 'ryujinx-game-a']]);
});
