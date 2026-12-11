'use strict';

// lib/games/games-prefs.js — the Games panel's per-source preferences (hidden sources, grid / list view, sort mode) and the games
// hidden one by one. XDG_CONFIG_HOME is pointed at a temp directory BEFORE the `require` (like config.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTempConfigHome } = require('../helpers/fs.js');

const { reset } = useTempConfigHome('gl-games-prefs-');
const gamesPrefs = require('../../lib/games/games-prefs.js');
const { cleanHiddenGames } = gamesPrefs;

test('getGamesHiddenSources — an empty array for a missing key', () => {
    reset();
    assert.deepEqual(gamesPrefs.getGamesHiddenSources(), []);
});

test('setGamesHiddenSources — takes over only known source ids, deduped', () => {
    reset();
    assert.deepEqual(gamesPrefs.setGamesHiddenSources(['steam', 'retro', 'steam']), ['steam', 'retro']);
    assert.deepEqual(gamesPrefs.getGamesHiddenSources(), ['steam', 'retro']);
    assert.deepEqual(gamesPrefs.setGamesHiddenSources(['steam', 'unknown-source']), ['steam']);
    assert.deepEqual(gamesPrefs.getGamesHiddenSources(), ['steam']);
});

test('setGamesHiddenSources — an empty array for non-array input (does not throw)', () => {
    reset();
    assert.deepEqual(gamesPrefs.setGamesHiddenSources('steam'), []);
    assert.deepEqual(gamesPrefs.setGamesHiddenSources(null), []);
});

test('getGamesViewMode — an empty map for a missing key', () => {
    reset();
    assert.deepEqual(gamesPrefs.getGamesViewMode(), {});
});

test('setGamesViewMode — saves a valid id+mode pair, keeps the existing deviations', () => {
    reset();
    assert.deepEqual(gamesPrefs.setGamesViewMode('all', 'grid'), { all: 'grid' });
    assert.deepEqual(gamesPrefs.setGamesViewMode('ryujinx', 'list'), { all: 'grid', ryujinx: 'list' });
    assert.deepEqual(gamesPrefs.getGamesViewMode(), { all: 'grid', ryujinx: 'list' });
});

test('setGamesViewMode — an unknown id OR invalid mode does not write, returns the current map', () => {
    reset();
    gamesPrefs.setGamesViewMode('all', 'grid');
    assert.deepEqual(gamesPrefs.setGamesViewMode('unknown-source', 'grid'), { all: 'grid' });
    assert.deepEqual(gamesPrefs.setGamesViewMode('ryujinx', 'nagyitva'), { all: 'grid' });
    assert.deepEqual(gamesPrefs.getGamesViewMode(), { all: 'grid' });
});

test('get/setGamesSortMode — a valid id+mode saved, an invalid one does not write', () => {
    reset();
    assert.deepEqual(gamesPrefs.getGamesSortMode(), {});
    assert.deepEqual(gamesPrefs.setGamesSortMode('all', 'recent'), { all: 'recent' });
    assert.deepEqual(gamesPrefs.setGamesSortMode('ryujinx', 'playtime'), { all: 'recent', ryujinx: 'playtime' });
    assert.deepEqual(gamesPrefs.setGamesSortMode('unknown', 'name'), { all: 'recent', ryujinx: 'playtime' });
    assert.deepEqual(gamesPrefs.setGamesSortMode('all', 'veletlen'), { all: 'recent', ryujinx: 'playtime' });
});

test('get/setHiddenGames — string keys only, without duplicates; bad input an empty list', () => {
    reset();
    assert.deepEqual(gamesPrefs.getHiddenGames(), []);
    assert.deepEqual(gamesPrefs.setHiddenGames(['steam-game-1', 'steam-game-1', 5, '', 'retroarch:snes:Zelda']), ['steam-game-1', 'retroarch:snes:Zelda']);
    assert.deepEqual(gamesPrefs.getHiddenGames(), ['steam-game-1', 'retroarch:snes:Zelda']);
    assert.deepEqual(gamesPrefs.setHiddenGames('not-an-array'), []);
    assert.equal(cleanHiddenGames(['x'.repeat(601)]).length, 0);
});
