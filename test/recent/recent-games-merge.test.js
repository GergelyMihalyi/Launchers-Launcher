'use strict';

// lib/recent/recent-games-merge.js — merging the "recently played" list of Lutris (an async CLI
// source) with the synchronous globalRecentGames() of usage.js, and the active RPCS3 config root. Every dependency is fake (fake Lutris
// library); the merge uses the REAL `mergeRecentGameLists` (the sorting/dedup contract).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRecentGamesMerge } = require('../../lib/recent/recent-games-merge.js');
const { mergeRecentGameLists } = require('../../lib/recent/usage.js');

const iso = (ms) => new Date(ms).toISOString();

function makeMerge(over = {}) {
    const calls = { log: [], lutrisQueries: [] };
    const launchers = over.launchers || [{ id: 'lutris', name: 'Lutris', cmd: 'lutris', args: [] }];
    const lutrisGames = over.lutrisGames || [];
    const merge = createRecentGamesMerge({
        getLaunchers: () => launchers,
        lutrisLibrary: {
            findInstalledGamesCached: over.findInstalledGamesCached || (async (entry) => {
                calls.lutrisQueries.push(entry);
                return lutrisGames;
            }),
            // The shape of the real lutris-library `findRecentlyPlayed`: lastPlayed desc, cut to max.
            findRecentlyPlayed: (games, max) => games
                .filter((g) => g.lastPlayed > 0)
                .sort((a, b) => b.lastPlayed - a.lastPlayed)
                .slice(0, max)
                .map((g) => ({ key: `lutris-game-${g.id}`, name: g.name, kind: 'lutris', lastLaunchedAt: iso(g.lastPlayed) })),
        },
        rpcs3Library: {
            rpcs3ConfigRoot: () => '/home/x/.config/rpcs3',
            rpcs3FlatpakConfigRoot: () => '/home/x/.var/app/net.rpcs3.RPCS3/config/rpcs3',
        },
        usage: { globalRecentGames: over.globalRecentGames || (() => []) },
        mergeRecentGameLists,
        log: (m) => calls.log.push(m),
    });
    return { merge, calls };
}

test('lutrisLauncherEntry — the added lutris launcher, otherwise null', () => {
    assert.equal(makeMerge().merge.lutrisLauncherEntry().id, 'lutris');
    assert.equal(makeMerge({ launchers: [{ id: 'steam', cmd: 'steam', args: [] }] }).merge.lutrisLauncherEntry(), null);
});

test('activeRpcs3ConfigRoot — flatpak launcher -> flatpak root; native OR not added -> ~/.config/rpcs3', () => {
    const flatpak = makeMerge({ launchers: [{ id: 'rpcs3', cmd: 'flatpak', args: ['run', 'net.rpcs3.RPCS3'] }] });
    assert.equal(flatpak.merge.activeRpcs3ConfigRoot(), '/home/x/.var/app/net.rpcs3.RPCS3/config/rpcs3');
    const native = makeMerge({ launchers: [{ id: 'rpcs3', cmd: 'rpcs3', args: [] }] });
    assert.equal(native.merge.activeRpcs3ConfigRoot(), '/home/x/.config/rpcs3');
    assert.equal(makeMerge({ launchers: [] }).merge.activeRpcs3ConfigRoot(), '/home/x/.config/rpcs3');
});

test('lutrisRecentGames — queries with the added launcher, gives the top N by lastPlayed', async () => {
    const { merge, calls } = makeMerge({
        lutrisGames: [
            { id: 1, name: 'Old', lastPlayed: 1000 },
            { id: 2, name: 'New', lastPlayed: 3000 },
            { id: 3, name: 'Never', lastPlayed: 0 },
        ],
    });
    const list = await merge.lutrisRecentGames(3);
    assert.deepEqual(list.map((g) => g.name), ['New', 'Old']);
    assert.equal(calls.lutrisQueries[0].id, 'lutris');
});

test('combinedRecentGames — the global list + Lutris merged chronologically, cut to max', async () => {
    const { merge } = makeMerge({
        globalRecentGames: (max) => [
            { key: 'steam-game-10', name: 'Steam A', lastLaunchedAt: iso(4000) },
            { key: 'heroic-game-x', name: 'Heroic B', lastLaunchedAt: iso(2000) },
        ].slice(0, max),
        lutrisGames: [
            { id: 7, name: 'Lutris C', lastPlayed: 3000 },
            { id: 8, name: 'Lutris D', lastPlayed: 1000 },
        ],
    });
    assert.deepEqual((await merge.combinedRecentGames(3)).map((g) => g.name), ['Steam A', 'Lutris C', 'Heroic B']);
    assert.deepEqual((await merge.combinedRecentGames(10)).map((g) => g.name), ['Steam A', 'Lutris C', 'Heroic B', 'Lutris D']);
});

test('combinedRecentGames — a failed Lutris query (timeout, crash) leaves only Lutris out, logged', async () => {
    const { merge, calls } = makeMerge({
        globalRecentGames: () => [{ key: 'steam-game-10', name: 'Steam A', lastLaunchedAt: iso(4000) }],
        findInstalledGamesCached: async () => { throw new Error('timed out'); },
    });
    assert.deepEqual((await merge.combinedRecentGames(12)).map((g) => g.name), ['Steam A']);
    assert.match(calls.log.join('\n'), /Lutris recently played error: timed out/);
});
