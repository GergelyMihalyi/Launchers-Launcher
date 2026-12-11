'use strict';

// lib/games/game-loaders.js — the Games panel's source table (`GAME_LOADERS`) and its warmup. The table's consistency with the
// warmup order and the registry: test/contracts/launcher-tables.test.js; the warmup's own behavior: test/games/games-warmup.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createGameLoaders } = require('../../lib/games/game-loaders.js');
const { EMULATOR_REGISTRY } = require('../../shared/launcher-registry.js');

function cached(fn) {
    const f = (...args) => fn(...args);
    f.invalidate = () => {};
    return f;
}

function fakeLoaders({ sent = [], steamInvalidated = [], isGameActive = () => false } = {}) {
    const steam = cached(() => [{ appid: '620', name: 'Portal 2' }]);
    steam.invalidate = () => steamInvalidated.push('steam');
    return createGameLoaders({
        config: { get: (k, d) => d },
        log: () => {},
        sendToRenderer: (channel, payload) => sent.push([channel, payload]),
        prefs: { getRetroOneVariant: () => true },
        findInstalledSteamGames: steam,
        defaultSteamRoot: () => '/steam',
        findInstalledHeroicGames: cached(() => []),
        heroicConfigRoot: () => '/heroic',
        lutrisLibrary: { findInstalledGamesCached: cached(async () => []) },
        findRetroarchSystemCounts: cached(() => []),
        findRetroarchGamesForSystem: cached(() => []),
        retroarchConfigRoot: () => '/ra',
        // every registry emulator has a row (the warmup order names them all)
        emulatorSources: Object.fromEntries(EMULATOR_REGISTRY.map((e) => [e.id, { loader: { load: () => [], invalidate: () => {} } }])),
        recentGamesMerge: { lutrisLauncherEntry: () => null },
        workerScans: { retroAll: cached(async () => []), custom: cached(async () => []) },
        isGameActive,
    });
}

test('loadGames — gives the source of GAME_LOADERS (the native playtime of game-details-ipc goes through this)', async () => {
    assert.equal((await fakeLoaders().loadGames('steam'))[0].appid, '620');
});

// A synchronous loader (the module's own TTL-cached `findInstalledGamesCached` — RecompLauncher) still gives a Promise: the
// metadata refresh chains `.catch` on it (`loadRows(...).catch is not a function` kept the RPCS3 GameTDB index from ever being built).
test('loadGames — always a Promise, also for a synchronous loader; its sync throw becomes a rejection', async () => {
    const loaders = fakeLoaders();
    const p = loaders.loadGames('steam');
    assert.equal(typeof p.then, 'function');
    assert.equal(typeof p.catch, 'function');
    await assert.rejects(loaders.loadGames('no-such-source'));
});

test('invalidateGameSource — clears that source\'s cache', () => {
    const steamInvalidated = [];
    fakeLoaders({ steamInvalidated }).invalidateGameSource('steam');
    assert.deepEqual(steamInvalidated, ['steam']);
});

test('refreshGames — a full rescan that reports its state to the renderer', async () => {
    const sent = [];
    const loaders = fakeLoaders({ sent });
    assert.deepEqual(await loaders.refreshGames(), { ok: true });
    assert.ok(sent.some(([channel]) => channel === 'games-warmup-state'));
    assert.equal(typeof loaders.getGamesWarmupState(), 'object');
});

test('scheduleGamesWarmup — due while a game runs, it waits for the game\'s end (re-checked on the busy retry)', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { GAMES_WARMUP_BUSY_RETRY_MS } = require('../../lib/timings.js');
    let busy = true;
    const done = [];
    const loaders = fakeLoaders({ isGameActive: () => busy });
    loaders.scheduleGamesWarmup('startup', {}, 2000, () => done.push('done'));
    t.mock.timers.tick(2000);
    assert.equal(loaders.getGamesWarmupState().running, false, 'held back while the game runs');
    busy = false;
    t.mock.timers.tick(GAMES_WARMUP_BUSY_RETRY_MS);
    assert.equal(loaders.getGamesWarmupState().running, true, 'started once the game ended');
});

test('createGameLoaders — a missing dep fails at construction', () => {
    assert.throws(() => createGameLoaders(/** @type {any} */ ({ config: {} })), /missing deps/);
});
