'use strict';

// renderer/games-panel/games-panel-nav.js — the grid / list navigation math (letter jump, chip cycle, view mode, grid arrows).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const {
    firstLetterOf, nextLetterIndex, gridNavIndex, nextInCycle, effectiveViewMode,
} = requireRenderer('games-panel/games-panel-nav.js');

test('firstLetterOf — trim + uppercase, empty/null -> ""', () => {
    assert.equal(firstLetterOf('  zelda'), 'Z');
    assert.equal(firstLetterOf('Adventure'), 'A');
    assert.equal(firstLetterOf(''), '');
    assert.equal(firstLetterOf(null), '');
});

const LABELS = [
    'Adventure Island',      // 0  A
    'Astro Boy',             // 1  A
    'Battletoads',           // 2  B
    'Bomberman',             // 3  B
    'Bubble Bobble',         // 4  B
    'Castlevania',           // 5  C
    'Zelda II',              // 6  Z
];

test('nextLetterIndex — forward to the start of the next first-letter group', () => {
    assert.equal(nextLetterIndex(LABELS, 0, 1), 2); // A -> B (first B)
    assert.equal(nextLetterIndex(LABELS, 2, 1), 5); // B -> C
    assert.equal(nextLetterIndex(LABELS, 5, 1), 6); // C -> Z
    assert.equal(nextLetterIndex(LABELS, 6, 1), 6); // Z -> nowhere further, stays on the last
});

test('nextLetterIndex — backward: first to the start of the current group, then to the start of the previous group', () => {
    assert.equal(nextLetterIndex(LABELS, 4, -1), 2); // from the middle of group B -> start of B
    assert.equal(nextLetterIndex(LABELS, 2, -1), 0); // from the start of B -> start of A
    assert.equal(nextLetterIndex(LABELS, 1, -1), 0); // from the middle of group A -> start of A
    assert.equal(nextLetterIndex(LABELS, 0, -1), 0); // from the start of A -> no previous, stays
});

test('nextLetterIndex — empty list / edge case', () => {
    assert.equal(nextLetterIndex([], 0, 1), 0);
    assert.equal(nextLetterIndex(['X'], 0, 1), 0);
    assert.equal(nextLetterIndex(['X'], 5, -1), 0); // out-of-range index klampolva
});

test('gridNavIndex — within the grid: ◀▶ = ±1 (does not cross a row boundary), ▲▼ = ±cols', () => {
    // 7 game cells, 3 columns, no retro row (total = 7)
    const cols = 3, nGames = 7, total = 7;
    assert.equal(gridNavIndex(0, 'right', { cols, nGames, total }), 1);
    assert.equal(gridNavIndex(2, 'right', { cols, nGames, total }), 2); // end of row -> stays
    assert.equal(gridNavIndex(3, 'left', { cols, nGames, total }), 3);  // start of row -> stays
    assert.equal(gridNavIndex(1, 'down', { cols, nGames, total }), 4);  // +cols
    assert.equal(gridNavIndex(4, 'up', { cols, nGames, total }), 1);    // -cols
    assert.equal(gridNavIndex(0, 'up', { cols, nGames, total }), 0);    // first row -> stays
    assert.equal(gridNavIndex(6, 'right', { cols, nGames, total }), 6); // last cell -> stays
});

test('gridNavIndex — from the bottom edge of the grid down to the first retro row, from there up back into the grid', () => {
    // 5 game cells (2 columns) + 2 retro rows -> total = 7, retro rows: 5, 6
    const cols = 2, nGames = 5, total = 7;
    assert.equal(gridNavIndex(4, 'down', { cols, nGames, total }), 5); // last grid row -> first retro row
    assert.equal(gridNavIndex(3, 'down', { cols, nGames, total }), 5); // +cols overshoots -> first retro row
    assert.equal(gridNavIndex(5, 'up', { cols, nGames, total }), 4);   // first retro row -> last grid cell
    assert.equal(gridNavIndex(5, 'down', { cols, nGames, total }), 6); // retro list: ±1
    assert.equal(gridNavIndex(6, 'down', { cols, nGames, total }), 6); // end of list -> stays
    assert.equal(gridNavIndex(6, 'left', { cols, nGames, total }), 6); // no ◀▶ in a retro row
});

test('gridNavIndex — headRows (the "recently played" summary bar)', () => {
    // 1 head row + 4 game cells (2 columns) + 2 retro rows -> total = 7 (index 0 = head)
    const cols = 2, nGames = 4, total = 7, headRows = 1;
    assert.equal(gridNavIndex(0, 'down', { cols, nGames, total, headRows }), 1); // head -> first cell of the grid
    assert.equal(gridNavIndex(0, 'left', { cols, nGames, total, headRows }), 0); // the head row's ◀▶ belongs to the caller, a no-op here
    assert.equal(gridNavIndex(1, 'up', { cols, nGames, total, headRows }), 0);   // top of the grid -> head
    assert.equal(gridNavIndex(1, 'right', { cols, nGames, total, headRows }), 2);
    assert.equal(gridNavIndex(4, 'down', { cols, nGames, total, headRows }), 5); // last grid row -> first retro row
    assert.equal(gridNavIndex(5, 'up', { cols, nGames, total, headRows }), 4);   // first retro row -> last grid cell
    assert.equal(gridNavIndex(6, 'down', { cols, nGames, total, headRows }), 6); // end of list -> stays

    // Header + retro list, EMPTY grid (nGames = 0) -> the list comes right under the head
    const total2 = 3, nGames2 = 0;
    assert.equal(gridNavIndex(0, 'down', { cols, nGames: nGames2, total: total2, headRows }), 1); // head -> first retro row
    assert.equal(gridNavIndex(1, 'up', { cols, nGames: nGames2, total: total2, headRows }), 0);   // first retro row -> head
});

test('nextInCycle — wrap-around stepping, unknown current -> start of the list', () => {
    const list = ['all', 'steam', 'gog', 'retro'];
    assert.equal(nextInCycle(list, 'all', 1), 'steam');
    assert.equal(nextInCycle(list, 'retro', 1), 'all');   // wraps around
    assert.equal(nextInCycle(list, 'all', -1), 'retro');   // wraps back around
    assert.equal(nextInCycle(list, 'no-such', 1), 'steam'); // i=0 -> +1
    assert.equal(nextInCycle([], 'all', 1), 'all');        // empty list -> unchanged
});

// The grid/list toggle of the "Games" panel (gamesViewMode config key, Settings →
// Launchers → "Game view").

test('effectiveViewMode — for a missing/invalid entry list for "all", grid for every other source (the default before the switch)', () => {
    assert.equal(effectiveViewMode({}, 'all'), 'list');
    assert.equal(effectiveViewMode({}, 'ryujinx'), 'grid');
    assert.equal(effectiveViewMode({}, 'retro'), 'grid');
    assert.equal(effectiveViewMode(undefined, 'all'), 'list');
    assert.equal(effectiveViewMode({ all: 'oops' }, 'all'), 'list'); // invalid value -> default
});

test('effectiveViewMode — the explicit value of the stored map overrides the default, in both directions', () => {
    assert.equal(effectiveViewMode({ all: 'grid' }, 'all'), 'grid');
    assert.equal(effectiveViewMode({ ryujinx: 'list' }, 'ryujinx'), 'list');
    assert.equal(effectiveViewMode({ ryujinx: 'list' }, 'pcsx2'), 'grid'); // other source untouched
});

// The Ryujinx + PCSX2 + PPSSPP + RPCS3 + melonDS + Cemu + Dolphin + DuckStation cover grid:
// all 8 EMULATOR_SOURCES emulators are grid cells by default
// (`isGridRow()`, the default behavior without the `gamesViewMode` toggle),
// the badge/favorite-key detection of `gamesGridHtml()` (`gridCellLabel` / `favoriteKeyOfRow`)
// and the cell computation of the grid navigation (`isGridRow`).
