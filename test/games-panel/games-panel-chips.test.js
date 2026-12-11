'use strict';

// renderer/games-panel/games-panel-chips.js — the pure core of the source chips (the rest reads the panel's module state and is covered by
// the renderer smoke test + the e2e run).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { sourceIncluded, filteredRowCount } = requireRenderer('games-panel/games-panel-chips.js');

// The source filter popup of the "Games" panel (△).

test('sourceIncluded — "all" filters by the hidden set, a specific chip returns only its own source (regardless of the hidden set)', () => {
    const hidden = new Set(['steam', 'retro']);
    assert.equal(sourceIncluded('all', hidden, 'steam'), false);
    assert.equal(sourceIncluded('all', hidden, 'gog'), true);
    assert.equal(sourceIncluded('all', new Set(), 'steam'), true);
    // On a specific chip (L2/R2 cycle) the exclusion does NOT count — per the scope decision
    assert.equal(sourceIncluded('steam', hidden, 'steam'), true);
    assert.equal(sourceIncluded('gog', hidden, 'steam'), false);
    // a game collection's chip never matches a launcher source (its rows are its own stored list)
    assert.equal(sourceIncluded('collection-abc', hidden, 'steam'), false);
});

test('filteredRowCount — the listed rows of a filteredGamesRows() result (the search v2 chip count)', () => {
    assert.equal(filteredRowCount({ gameRows: [1, 2], unifiedRows: [3], retroRows: [], emulatorRows: { pcsx2: [4, 5, 6], melonds: [] } }), 6);
    assert.equal(filteredRowCount({ gameRows: [], unifiedRows: [], retroRows: [], emulatorRows: {} }), 0);
});

test('filteredGamesRows("all") under another active chip — ALL keeps every source (its memo is not built under the chip)', () => {
    const { filteredGamesRows } = requireRenderer('games-panel/games-panel-chips.js');
    const gp = requireRenderer('games-panel/games-panel.js');
    const { setGamesPanelQuery } = requireRenderer('games-panel/games-panel-search.js');
    const { setGamesUnifiedCache } = requireRenderer('games-panel/games-panel-unified.js');
    gp.setGamesPanelRows([
        { type: 'game', source: 'steam', appid: '620', name: 'Portal 2' },
        { type: 'game', source: 'gog', appName: 'pk', name: 'Portal Knights' },
        { type: 'game', source: 'gog', appName: 'hades', name: 'Hades' },
    ]);
    gp.setGamesPanelRetroUnified(null);
    setGamesUnifiedCache(null);
    gp.setGamesPanelSource('steam');
    setGamesPanelQuery('portal');
    assert.deepEqual(filteredGamesRows('all').unifiedRows.map((r) => r.name), ['Portal 2', 'Portal Knights']); // the chip count's call
    gp.setGamesPanelSource('all');
    setGamesPanelQuery('');
    assert.deepEqual(filteredGamesRows('all').unifiedRows.map((r) => r.name), ['Hades', 'Portal 2', 'Portal Knights']);
});

test('filteredGamesRows("retro") under a search — an individually hidden ROM is not listed', () => {
    const { filteredGamesRows } = requireRenderer('games-panel/games-panel-chips.js');
    const gp = requireRenderer('games-panel/games-panel.js');
    const { setGamesPanelQuery } = requireRenderer('games-panel/games-panel-search.js');
    const filter = requireRenderer('games-panel/games-panel-filter.js');
    const { retroGroupsToUnifiedRows } = requireRenderer('games-panel/games-panel-unified.js');
    gp.setGamesPanelRows([{ type: 'retro-system', system: 'NES', count: 2 }]);
    gp.setGamesPanelRetroUnified(retroGroupsToUnifiedRows([{ system: 'NES', games: [
        { label: 'Mario Bros.', path: '/n/1.nes' }, { label: 'Super Mario Bros.', path: '/n/2.nes' },
    ] }]));
    filter.applyHiddenGamesFromMain(['retroarch:NES:Mario Bros.']);
    setGamesPanelQuery('mario');
    assert.deepEqual(filteredGamesRows('retro').unifiedRows.map((r) => r.name), ['Super Mario Bros.']);
    filter.applyHiddenGamesFromMain([]);
    setGamesPanelQuery('');
    gp.setGamesPanelRetroUnified(null);
});
