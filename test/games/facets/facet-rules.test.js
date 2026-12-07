'use strict';

// lib/games/facets/facet-rules.js — a game's source data → the shared filter vocabulary (platform, genre ids, players on one machine).
const test = require('node:test');
const assert = require('node:assert/strict');
const {
    genreIds, steamGenreIds, steamLocalPlayers, modesLocalPlayers, playerCount, platformOfRetroSystem, compactFacets, GENRE_RULES,
    STEAM_GENRE_IDS,
} = require('../../../lib/games/facets/facet-rules.js');
const { GAME_PLATFORMS, GAME_GENRES } = require('../../../shared/facet-vocabulary.js');
const { EMU_SYSTEMS } = require('../../../lib/emu-setup/emu-systems.js');

test('the rules only name vocabulary genres, and every vocabulary genre has a rule', () => {
    const ruled = new Set(GENRE_RULES.map(([, id]) => id));
    for (const id of ruled) assert.ok(GAME_GENRES.includes(id), id);
    for (const id of GAME_GENRES) assert.ok(ruled.has(id), `no rule for ${id}`);
    for (const id of Object.values(STEAM_GENRE_IDS)) assert.ok(GAME_GENRES.includes(id), id);
});

test('genreIds — the sources\' English genre words (RetroArch, GameTDB, nlib, GOG, DuckStation) → ids in the vocabulary order', () => {
    assert.deepEqual(genreIds(['Action / Shooter']), ['action', 'shooter']);
    assert.deepEqual(genreIds(['Role-playing (RPG)', 'Action RPG']), ['action', 'rpg']);
    assert.deepEqual(genreIds(['3D Platformer', 'Platform']), ['platformer']);
    assert.deepEqual(genreIds(["Beat'em Up", "Shoot'em Up"]), ['action', 'shooter']);
    assert.deepEqual(genreIds(['Racing / Motorsport']), ['racing'], 'a motorsport is no "sports" game');
    assert.deepEqual(genreIds(['Sports - Soccer', 'Driving / Racing']), ['racing', 'sports']);
    assert.deepEqual(genreIds(['Survival Horror', 'Board', 'Gambling', 'Music', 'Puzzle', 'Strategy', 'Simulation', 'Fighting']),
        ['fighting', 'strategy', 'puzzle', 'simulation', 'horror', 'music', 'party']);
    assert.deepEqual(genreIds(['Visual Novel', 'Point & Click']), ['adventure']);
    assert.deepEqual(genreIds(['Education', 'Indie', '', null, 3]), []);
    assert.deepEqual(genreIds('Action'), [], 'not a list');
});

test('steamGenreIds / steamLocalPlayers — the stable Steam ids (genre words are localized)', () => {
    assert.deepEqual(steamGenreIds([25, '1', 23, 37]), ['action', 'adventure']);
    assert.deepEqual(steamGenreIds(undefined), []);
    assert.equal(steamLocalPlayers([2, 1, 9, 38]), 1, 'single-player + online multi / co-op only');
    assert.equal(steamLocalPlayers([1, 39]), 2, 'shared / split screen co-op');
    assert.equal(steamLocalPlayers([44]), 2, 'Remote Play Together = local multiplayer');
    assert.equal(steamLocalPlayers([1, 36]), null);
    assert.equal(steamLocalPlayers(null), null);
});

test('modesLocalPlayers — split / shared screen = 2+, single-player = 1, online multiplayer says nothing', () => {
    assert.equal(modesLocalPlayers(['Single Player', 'Split screen']), 2);
    assert.equal(modesLocalPlayers(['single-player', 'multiplayer', 'co-operative']), 1);
    assert.equal(modesLocalPlayers(['multiplayer']), null);
    assert.equal(modesLocalPlayers([]), null);
});

test('playerCount — 1…16 only', () => {
    assert.equal(playerCount(4), 4);
    assert.equal(playerCount(' 2 '), 2);
    assert.equal(playerCount(0), null);
    assert.equal(playerCount(17), null);
    assert.equal(playerCount(2.5), null);
    assert.equal(playerCount(undefined), null);
});

test('platformOfRetroSystem — the game folder table, the vocabulary\'s extra names / prefixes, else its own `ra:` platform', () => {
    assert.equal(platformOfRetroSystem('Nintendo - Super Nintendo Entertainment System'), 'snes');
    assert.equal(platformOfRetroSystem('Sony - PlayStation'), 'psx');
    assert.equal(platformOfRetroSystem('Sega - SG-1000'), 'sg-1000');
    assert.equal(platformOfRetroSystem('MAME 2003-Plus'), 'arcade');
    assert.equal(platformOfRetroSystem('FBNeo - Arcade Games'), 'arcade');
    assert.equal(platformOfRetroSystem('DOS'), 'dos');
    assert.equal(platformOfRetroSystem('My Own List'), 'ra:My Own List');
});

test('every game folder system has a labelled platform; the vocabulary ids are unique', () => {
    const ids = GAME_PLATFORMS.map((p) => p.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const s of EMU_SYSTEMS) assert.ok(ids.includes(s.folder), `${s.folder}: no GAME_PLATFORMS row`);
    for (const p of GAME_PLATFORMS) assert.ok(typeof p.label === 'string' && p.label, p.id);
    assert.ok(ids.includes('pc'));
});

test('compactFacets — only the known fields', () => {
    assert.deepEqual(compactFacets({ platform: 'pc', genres: [], players: null, played: false }), { platform: 'pc' });
    assert.deepEqual(compactFacets({ genres: ['rpg'], players: 2, played: true }), { genres: ['rpg'], players: 2, played: true });
    assert.deepEqual(compactFacets({}), {});
});
