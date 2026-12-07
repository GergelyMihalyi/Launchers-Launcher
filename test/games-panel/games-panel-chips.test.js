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
