'use strict';

// renderer/games-panel/games-panel-facets.js — the △ filter's pure core: a row → its filter values (main's facts + the own launches), the
// match, the popup's per-value counts / options / labels (the wiring is covered by the renderer smoke test + the e2e run).
const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { GAME_GENRES } = require('../../shared/facet-vocabulary.js');
const { I18N } = requireRenderer('i18n/i18n.js');
const { gameListRowFromApi } = requireRenderer('games-panel/games-panel-sources.js');
const {
    FACET_FILTER_NONE, isFacetFilterActive, systemFacetFilter, facetValuesOf, facetValuesPass, facetFilterRows, retroSystemFacetPasses,
    facetCounts, facetOptions, facetPlatformLabel, facetValueLabel, facetSummary,
} = requireRenderer('games-panel/games-panel-facets.js');

const SNES = 'Nintendo - Super Nintendo Entertainment System';
const DATA = {
    keys: {
        'steam-game-620': { platform: 'pc', genres: ['puzzle', 'adventure'], players: 2, played: true },
        'steam-game-730': { platform: 'pc', genres: ['shooter'] },
        'pcsx2-game-SLUS-1': { platform: 'ps2', genres: ['racing'], players: 4 },
    },
    retro: {
        [SNES]: { platform: 'snes', games: { 'Zelda: A Link': { genres: ['adventure', 'rpg'] }, 'Mario Kart': { genres: ['racing'], players: 2 } } },
        'My List': { platform: 'ra:My List', games: {} },
    },
};
const f = (o) => ({ ...FACET_FILTER_NONE, ...o });
const t = (key, p) => (p && p.n != null ? `${key}:${p.n}` : key);

test('isFacetFilterActive / systemFacetFilter — any set dimension; the drill-down drops only the platform', () => {
    assert.equal(isFacetFilterActive(FACET_FILTER_NONE), false);
    assert.equal(isFacetFilterActive(null), false);
    for (const o of [{ platform: 'pc' }, { genre: 'rpg' }, { players: 2 }, { unplayed: true }]) assert.equal(isFacetFilterActive(f(o)), true);
    assert.deepEqual(systemFacetFilter(f({ platform: 'snes', genre: 'rpg' })), f({ genre: 'rpg' }));
    const none = f({ genre: 'rpg' });
    assert.equal(systemFacetFilter(none), none, 'unchanged = the same object (the memos watch identity)');
});

test('facetValuesOf — every row shape of the panel finds its facts', () => {
    const steam = gameListRowFromApi({ source: 'steam', appid: 620, name: 'Portal 2' });
    assert.deepEqual(facetValuesOf(DATA, {}, steam), { platform: 'pc', genres: ['puzzle', 'adventure'], players: 2, played: true });
    assert.deepEqual(facetValuesOf(DATA, {}, { type: 'pcsx2-game', serial: 'SLUS-1', id: 'SLUS-1' }),
        { platform: 'ps2', genres: ['racing'], players: 4, played: false });
    assert.deepEqual(facetValuesOf(DATA, {}, { type: 'unified', favKey: 'steam-game-730' }),
        { platform: 'pc', genres: ['shooter'], players: 0, played: false });
    // a ROM of ALL / a pinned ROM (a ':' in the label) / a drill-down entry: the system's platform + the label's data
    const zelda = { platform: 'snes', genres: ['adventure', 'rpg'], players: 0, played: false };
    assert.deepEqual(facetValuesOf(DATA, {}, { type: 'unified', favKey: `retroarch:${SNES}:Zelda: A Link`, retroSystem: SNES, name: 'Zelda: A Link' }), zelda);
    assert.deepEqual(facetValuesOf(DATA, {}, { type: 'favorite', key: `retroarch:${SNES}:Zelda: A Link`, kind: 'retroarch', params: { system: SNES } }), zelda);
    assert.deepEqual(facetValuesOf(DATA, {}, { label: 'Zelda: A Link' }, SNES), zelda);
    assert.deepEqual(facetValuesOf(DATA, {}, { label: 'Unknown' }, SNES), { platform: 'snes', genres: [], players: 0, played: false });
    // no facts at all → nothing known
    assert.deepEqual(facetValuesOf(DATA, {}, { type: 'favorite', key: 'custom-game-x', kind: 'custom' }),
        { platform: null, genres: [], players: 0, played: false });
    assert.deepEqual(facetValuesOf(null, {}, { label: 'x' }, SNES), { platform: null, genres: [], players: 0, played: false });
    // a `__proto__` label stays a plain miss
    assert.equal(facetValuesOf(DATA, {}, { label: '__proto__' }, SNES).platform, 'snes');
});

test('facetValuesOf — the panel\'s own launches (the sort stats) count as played', () => {
    const stats = { 'steam-game-730': { at: 1700000000000, totalMs: 0 }, [`retroarch:${SNES}:Mario Kart`]: { at: 0, totalMs: 60000 } };
    assert.equal(facetValuesOf(DATA, stats, { type: 'unified', favKey: 'steam-game-730' }).played, true);
    assert.equal(facetValuesOf(DATA, stats, { label: 'Mario Kart' }, SNES).played, true);
    assert.equal(facetValuesOf(DATA, { 'steam-game-730': { at: 0, totalMs: 0 } }, { type: 'unified', favKey: 'steam-game-730' }).played, false);
});

test('facetValuesPass — every set dimension; `skip` leaves one out; players = at least N', () => {
    const v = { platform: 'snes', genres: ['racing'], players: 2, played: false };
    assert.equal(facetValuesPass(FACET_FILTER_NONE, v), true);
    assert.equal(facetValuesPass(f({ platform: 'snes', genre: 'racing', players: 2, unplayed: true }), v), true);
    assert.equal(facetValuesPass(f({ players: 3 }), v), false);
    assert.equal(facetValuesPass(f({ platform: 'pc' }), v), false);
    assert.equal(facetValuesPass(f({ platform: 'pc' }), v, 'platform'), true);
    assert.equal(facetValuesPass(f({ genre: 'rpg' }), v), false);
    assert.equal(facetValuesPass(f({ unplayed: true }), { ...v, played: true }), false);
});

test('facetFilterRows — no facts yet → no rows; else the passing ones in order', () => {
    const rows = [{ label: 'Zelda: A Link' }, { label: 'Mario Kart' }, { label: 'Other' }];
    assert.deepEqual(facetFilterRows(rows, f({ genre: 'racing' }), null, {}, SNES), []);
    assert.deepEqual(facetFilterRows(rows, f({ players: 2 }), DATA, {}, SNES), [rows[1]]);
    assert.deepEqual(facetFilterRows(rows, f({ unplayed: true }), DATA, { [`retroarch:${SNES}:Other`]: { at: 1 } }, SNES), rows.slice(0, 2));
});

test('retroSystemFacetPasses — the summary row: its platform, and a ROM with the genre / players asked for', () => {
    assert.equal(retroSystemFacetPasses(f({ platform: 'snes' }), DATA, SNES), true);
    assert.equal(retroSystemFacetPasses(f({ platform: 'pc' }), DATA, SNES), false);
    assert.equal(retroSystemFacetPasses(f({ genre: 'rpg' }), DATA, SNES), true);
    assert.equal(retroSystemFacetPasses(f({ genre: 'rpg', players: 2 }), DATA, SNES), false, 'one ROM must have both');
    assert.equal(retroSystemFacetPasses(f({ unplayed: true }), DATA, SNES), true);
    assert.equal(retroSystemFacetPasses(f({ genre: 'rpg' }), DATA, 'My List'), false);
    assert.equal(retroSystemFacetPasses(f({ unplayed: true }), null, SNES), false);
});

const ROWS = [
    { type: 'unified', favKey: 'steam-game-620' },
    { type: 'unified', favKey: 'steam-game-730' },
    { type: 'unified', favKey: 'pcsx2-game-SLUS-1' },
    { type: 'unified', favKey: `retroarch:${SNES}:Zelda: A Link`, retroSystem: SNES, name: 'Zelda: A Link' },
    { type: 'unified', favKey: `retroarch:${SNES}:Mario Kart`, retroSystem: SNES, name: 'Mario Kart' },
    { type: 'unified', favKey: 'custom-game-1' },
];

test('facetCounts — each dimension counted under the OTHER set ones; players as N+', () => {
    const c = facetCounts(ROWS, FACET_FILTER_NONE, DATA, {});
    assert.deepEqual(Object.fromEntries(c.platform), { pc: 2, ps2: 1, snes: 2 });
    assert.deepEqual(Object.fromEntries(c.genre), { puzzle: 1, adventure: 2, shooter: 1, racing: 2, rpg: 1 });
    assert.deepEqual(Object.fromEntries(c.players), { 2: 3, 3: 1, 4: 1 });
    assert.equal(c.unplayed, 5);
    assert.equal(c.total, 6);
    // platform = snes: the genres / players count only the SNES games, the platforms ignore their own choice
    const s = facetCounts(ROWS, f({ platform: 'snes' }), DATA, {});
    assert.deepEqual(Object.fromEntries(s.platform), { pc: 2, ps2: 1, snes: 2 });
    assert.deepEqual(Object.fromEntries(s.genre), { adventure: 1, rpg: 1, racing: 1 });
    assert.deepEqual(Object.fromEntries(s.players), { 2: 1 });
    assert.equal(s.total, 2);
    assert.equal(facetCounts(ROWS, FACET_FILTER_NONE, null, {}).total, 0);
});

test('facetOptions — "any" first, the values with a game (vocabulary order, RetroArch-only lists after), the chosen one kept', () => {
    const counts = facetCounts([...ROWS, { label: 'x' }].slice(0, 6), FACET_FILTER_NONE, DATA, {});
    counts.platform.set('ra:My List', 3);
    assert.deepEqual(facetOptions('platform', counts, FACET_FILTER_NONE), ['', 'pc', 'snes', 'ps2', 'ra:My List']);
    assert.deepEqual(facetOptions('platform', counts, f({ platform: 'n64' })), ['', 'pc', 'n64', 'snes', 'ps2', 'ra:My List']);
    assert.deepEqual(facetOptions('platform', counts, f({ platform: 'ra:Gone' })), ['', 'pc', 'snes', 'ps2', 'ra:Gone', 'ra:My List']);
    assert.deepEqual(facetOptions('genre', counts, FACET_FILTER_NONE), ['', 'adventure', 'rpg', 'shooter', 'racing', 'puzzle']);
    assert.deepEqual(facetOptions('players', counts, FACET_FILTER_NONE), [0, 2, 3, 4]);
    assert.deepEqual(facetOptions('players', facetCounts([], FACET_FILTER_NONE, DATA, {}), f({ players: 3 })), [0, 3]);
});

test('labels — platform names, RetroArch-only lists by their own name, genres / players through the translator, the summary', () => {
    assert.equal(facetPlatformLabel('snes'), 'SNES');
    assert.equal(facetPlatformLabel('ra:My List'), 'My List');
    assert.equal(facetPlatformLabel('nope'), 'nope');
    assert.equal(facetValueLabel('genre', '', t), 'games.facetAny');
    assert.equal(facetValueLabel('players', 0, t), 'games.facetAny');
    assert.equal(facetValueLabel('platform', 'pc', t), 'PC');
    assert.equal(facetValueLabel('genre', 'rpg', t), 'games.genre.rpg');
    assert.equal(facetValueLabel('players', 3, t), 'games.facetPlayersN:3');
    assert.equal(facetSummary(f({ platform: 'snes', genre: 'rpg', players: 2, unplayed: true }), t),
        'SNES · games.genre.rpg · games.facetPlayersN:2 · games.facetUnplayed');
    assert.equal(facetSummary(FACET_FILTER_NONE, t), '');
});

test('i18n — every genre and dimension has its label in both tables (the keys are built, the i18n-keys test cannot see them)', () => {
    const keys = [...GAME_GENRES.map((id) => `games.genre.${id}`), ...['platform', 'genre', 'players'].map((d) => `games.facet.${d}`)];
    for (const lang of ['hu', 'en']) for (const k of keys) assert.ok(I18N[lang][k], `${lang}: ${k}`);
});

test('facetValuesOf — a collapsed title is played when any of its versions is (only the Europe one in RetroArch\'s history)', () => {
    const data = { retro: { [SNES]: { platform: 'snes', games: { 'Aladdin (Europe)': { played: true } } } } };
    const variants = [{ label: 'Aladdin (USA)', path: '/r/a-usa.sfc' }, { label: 'Aladdin (Europe)', path: '/r/a-eu.sfc' }];
    const drill = facetValuesOf(data, {}, { label: 'Aladdin (USA)', path: '/r/a-usa.sfc', variants }, SNES);
    const all = facetValuesOf(data, {}, { type: 'unified', favKey: 'x', retroSystem: SNES, name: 'Aladdin (USA)', variants });
    for (const v of [drill, all]) {
        assert.equal(v.played, true);
        assert.equal(facetValuesPass(f({ unplayed: true }), v), false);
    }
    assert.equal(facetValuesOf(data, {}, { label: 'Aladdin (USA)' }, SNES).played, false, 'no versions: only its own label');
});
