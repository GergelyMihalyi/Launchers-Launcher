'use strict';

// renderer/games-panel/games-panel-filter.js — the △ popup's row list (the input / rendering is covered by the renderer smoke test).
const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { gamesFilterRowList } = requireRenderer('games-panel/games-panel-filter.js');

const kinds = (rows) => rows.map((r) => r.dim || r.id || r.kind);

test('gamesFilterRowList — root: the facets, "clear" only with an active filter, the launchers of ALL from 2, "show hidden" when any', () => {
    assert.deepEqual(kinds(gamesFilterRowList({ system: false, active: false, sources: ['steam'], hiddenGames: false })),
        ['platform', 'genre', 'players', 'unplayed']);
    assert.deepEqual(kinds(gamesFilterRowList({ system: false, active: true, sources: ['steam', 'retro'], hiddenGames: true })),
        ['platform', 'genre', 'players', 'unplayed', 'clear', 'steam', 'retro', 'showHidden']);
});

test('gamesFilterRowList — the RetroArch drill-down: no platform (the system is one), no launchers', () => {
    assert.deepEqual(kinds(gamesFilterRowList({ system: true, active: true, sources: ['steam', 'retro'], hiddenGames: true })),
        ['genre', 'players', 'unplayed', 'clear', 'showHidden']);
});
