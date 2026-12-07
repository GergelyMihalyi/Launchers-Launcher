'use strict';

// lib/games/facets/game-facets.js — every game of the Games panel → its filter facts, keyed like the renderer keys its rows.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../../helpers/renderer-env.js');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const { createGameFacets, facetKey, descriptorPlatform } = require('../../../lib/games/facets/game-facets.js');
const { combineGamesList } = require('../../../lib/games/games-list.js');
const { EMULATOR_REGISTRY } = require('../../../shared/launcher-registry.js');
const { dolphinPlatform } = require('../../../lib/launchers/dolphin-library.js');
// The renderer's row keys.
const { gameListRowFromApi } = requireRenderer('games-panel/games-panel-sources.js');
const { sortKeyOfRow } = requireRenderer('games-panel/games-panel-unified.js');

test('facetKey = the renderer\'s key of the same game (store rows through list-games, emulator rows as the panel spreads them)', () => {
    const steam = [{ appid: 620, name: 'Portal 2' }];
    const heroic = [{ appName: 'Jaguar', name: 'Subnautica', runner: 'legendary' }, { appName: '12', name: 'G', runner: 'gog' }];
    const lutris = [{ id: 7, name: 'L' }];
    for (const row of combineGamesList(steam, heroic, lutris)) {
        const raw = row.source === 'steam' ? steam[0] : row.source === 'lutris' ? lutris[0] : heroic.find((h) => h.appName === row.appName);
        const source = row.source === 'steam' || row.source === 'lutris' ? row.source : 'heroic';
        assert.equal(facetKey(source, raw), sortKeyOfRow(gameListRowFromApi(row)), row.id);
    }
    for (const e of EMULATOR_REGISTRY) {
        const raw = { [e.idField]: 'X1', id: 'X1', name: 'n' };
        assert.equal(facetKey(e.id, raw), sortKeyOfRow({ type: `${e.id}-game`, ...raw }), e.id);
    }
    assert.equal(facetKey('steam', { name: 'no id' }), null);
    assert.equal(facetKey('unknown', { id: 1 }), null);
    assert.equal(facetKey('steam', null), null);
});

test('descriptorPlatform — an id or a function of the row; Dolphin: GameCube / Wii by the Game ID', () => {
    assert.equal(descriptorPlatform({ platform: 'ps2' }, {}), 'ps2');
    assert.equal(descriptorPlatform({}, {}), null);
    assert.equal(descriptorPlatform({ platform: dolphinPlatform }, { gameId: 'GALE01' }), 'gc');
    assert.equal(descriptorPlatform({ platform: dolphinPlatform }, { gameId: 'RMCP01' }), 'wii');
    assert.equal(descriptorPlatform({ platform: dolphinPlatform }, { path: '/r/Channel.wad' }), 'wii');
    assert.equal(descriptorPlatform({ platform: dolphinPlatform }, { path: '/r/homebrew.dol' }), null);
});

function harness({ rows = {}, failing = [] } = {}) {
    const heroicRoot = tmpDir('gl-facets-heroic-');
    writeFile(heroicRoot, 'store/timestamp.json', JSON.stringify({ g1: { lastPlayed: '2026-01-01T00:00:00Z' } }));
    const raRoot = tmpDir('gl-facets-ra-');
    writeFile(raRoot, 'playlists/logs/Mesen/Contra (USA).lrtl', '{}');
    const logs = [];
    const facets = createGameFacets({
        loadGames: async (id) => {
            if (failing.includes(id)) throw new Error(`${id} down`);
            return rows[id] || [];
        },
        facts: {
            steam: async (appid) => (String(appid) === '620' ? { genreIds: [1, 25], categories: [2, 39] } : null),
            heroic: async (p) => (p.appName === 'g1' ? { genres: ['Puzzle'], modes: ['single-player'] } : {}),
            retroarch: async (system) => (system === 'Nintendo - Nintendo Entertainment System'
                ? { 'Contra (USA)': { genres: ['Action / Shooter'], players: 2 }, 'Unknown (USA)': null } : null),
            emulator: async (id, list) => list.map((r) => (id === 'pcsx2' && r.serial === 'SLUS-1' ? { genres: ['Racing'], players: 4 } : null)),
        },
        emulatorSources: {
            pcsx2: { platform: 'ps2', nativePlay: (r) => (r.serial === 'SLUS-2' ? { playtimeMs: 1000 } : null) },
            dolphin: { platform: dolphinPlatform },
        },
        heroicConfigRoot: () => heroicRoot,
        retroarchConfigRoot: () => raRoot,
        log: (m) => logs.push(m),
    });
    return { facets, logs };
}

test('build — store games are PC (+ Steam ids, Heroic modes / timestamps, Lutris last launch), emulators by descriptor, RetroArch per system', async () => {
    const { facets } = harness({
        rows: {
            steam: [{ appid: 620, lastPlayed: 1700000000 }, { appid: 730, lastPlayed: 0 }],
            heroic: [{ appName: 'g1', runner: 'gog' }, { appName: 'g2', runner: 'legendary' }],
            lutris: [{ id: 5, lastLaunchedAt: '2026-01-01T00:00:00Z' }, { id: 6 }],
            pcsx2: [{ id: 'a', serial: 'SLUS-1' }, { id: 'b', serial: 'SLUS-2' }],
            dolphin: [{ id: 'd', gameId: 'GALE01' }],
            retroAll: [
                { system: 'Nintendo - Nintendo Entertainment System', games: [
                    { label: 'Contra (USA)', path: '/r/Contra (USA).nes' }, { label: 'Unknown (USA)', path: '/r/u.nes' }, { label: '' },
                ] },
                { system: 'My List', games: [{ label: 'X', path: '/r/x' }] },
                null,
            ],
        },
    });
    const { keys, retro } = await facets.build();
    assert.deepEqual(keys['steam-game-620'], { platform: 'pc', genres: ['action', 'adventure'], players: 2, played: true });
    assert.deepEqual(keys['steam-game-730'], { platform: 'pc' });
    assert.deepEqual(keys['heroic-game-g1'], { platform: 'pc', genres: ['puzzle'], players: 1, played: true });
    assert.deepEqual(keys['heroic-game-g2'], { platform: 'pc' });
    assert.deepEqual(keys['lutris-game-5'], { platform: 'pc', played: true });
    assert.deepEqual(keys['lutris-game-6'], { platform: 'pc' });
    assert.deepEqual(keys['pcsx2-game-a'], { platform: 'ps2', genres: ['racing'], players: 4 });
    assert.deepEqual(keys['pcsx2-game-b'], { platform: 'ps2', played: true });
    assert.deepEqual(keys['dolphin-game-d'], { platform: 'gc' });
    assert.deepEqual(retro, {
        'Nintendo - Nintendo Entertainment System': {
            platform: 'nes', games: { 'Contra (USA)': { genres: ['action', 'shooter'], players: 2, played: true } },
        },
        'My List': { platform: 'ra:My List', games: {} },
    });
});

test('build — a failing source is logged and left out, the rest still answers', async () => {
    const { facets, logs } = harness({ rows: { lutris: [{ id: 1 }] }, failing: ['steam', 'retroAll'] });
    const res = await facets.build();
    assert.deepEqual(res.keys, { 'lutris-game-1': { platform: 'pc' } });
    assert.deepEqual(res.retro, {});
    assert.ok(logs.some((l) => l.includes('steam down')));
    assert.ok(logs.some((l) => l.includes('retroAll down')));
});
