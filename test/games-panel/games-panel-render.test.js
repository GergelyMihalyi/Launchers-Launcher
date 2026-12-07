'use strict';

// renderer/games-panel/games-panel-render.js — pure helpers of the grid cells and the ROM access warning (the navigation math:
// games-panel-nav.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { EMULATOR_SOURCES, gameListRowFromApi } = requireRenderer('games-panel/games-panel-sources.js');
const {
    gridCellLabel, gridCellKey, isGridRow, romAccessWarningHtml,
} = requireRenderer('games-panel/games-panel-render.js');

test('gridCellLabel — for game/favorite/emulator(grid) rows gives the source badge', () => {
    assert.equal(gridCellLabel({ type: 'game', source: 'steam' }), 'STEAM');
    assert.equal(gridCellLabel({ type: 'game', source: 'unknown' }), 'UNKNOWN');
    assert.equal(gridCellLabel({ type: 'favorite', sourceLabel: 'GOG' }), 'GOG');
    assert.equal(gridCellLabel({ type: 'ryujinx-game', id: 'a' }), 'RYUJINX');
    assert.equal(gridCellLabel({ type: 'pcsx2-game', id: 'a' }), 'PCSX2');
    assert.equal(gridCellLabel({ type: 'ppsspp-game', id: 'a' }), 'PPSSPP');
    assert.equal(gridCellLabel({ type: 'rpcs3-game', titleId: 'a' }), 'RPCS3');
    assert.equal(gridCellLabel({ type: 'melonds-game', id: 'a' }), 'MELONDS');
    assert.equal(gridCellLabel({ type: 'cemu-game', id: 'a' }), 'CEMU');
    assert.equal(gridCellLabel({ type: 'dolphin-game', id: 'a' }), 'DOLPHIN');
    assert.equal(gridCellLabel({ type: 'duckstation-game', id: 'a' }), 'DUCKSTATION');
    assert.equal(gridCellLabel({ type: 'retro-system', system: 'NES' }), ''); // not a grid row
    assert.equal(gridCellLabel({ type: 'unified', sourceLabel: 'RPCS3' }), 'RPCS3'); // ALL view in grid mode
});

test('gridCellKey — returns the same key format as toggleFavoriteFocused()', () => {
    assert.equal(gridCellKey({ type: 'game', source: 'steam', appid: '620' }), 'steam-game-620');
    assert.equal(gridCellKey({ type: 'favorite', key: 'lutris-game-7' }), 'lutris-game-7');
    assert.equal(gridCellKey({ type: 'ryujinx-game', id: 'abc' }), 'ryujinx-game-abc');
    assert.equal(gridCellKey({ type: 'pcsx2-game', id: 'x1' }), 'pcsx2-game-x1');
    assert.equal(gridCellKey({ type: 'ppsspp-game', id: 'xyz' }), 'ppsspp-game-xyz');
    assert.equal(gridCellKey({ type: 'rpcs3-game', titleId: 'BLUS12345' }), 'rpcs3-game-BLUS12345');
    assert.equal(gridCellKey({ type: 'melonds-game', id: 'nds1' }), 'melonds-game-nds1');
    assert.equal(gridCellKey({ type: 'cemu-game', id: 'c1' }), 'cemu-game-c1');
    assert.equal(gridCellKey({ type: 'dolphin-game', id: 'do1' }), 'dolphin-game-do1');
    assert.equal(gridCellKey({ type: 'duckstation-game', id: 'd1' }), 'duckstation-game-d1');
    assert.equal(gridCellKey({ type: 'retro-system', system: 'NES' }), null);
    assert.equal(gridCellKey({ type: 'unified', favKey: 'rpcs3-game-BLUS12345' }), 'rpcs3-game-BLUS12345');
});

test('isGridRow — game/favorite/emulator rows are grid cells by default (no .grid field), everything else (unified/retro-system/recent) is a list row', () => {
    assert.equal(isGridRow({ type: 'game' }), true);
    assert.equal(isGridRow({ type: 'favorite' }), true);
    assert.equal(isGridRow({ type: 'ryujinx-game' }), true);
    assert.equal(isGridRow({ type: 'pcsx2-game' }), true);
    assert.equal(isGridRow({ type: 'ppsspp-game' }), true);
    assert.equal(isGridRow({ type: 'rpcs3-game' }), true);
    assert.equal(isGridRow({ type: 'melonds-game' }), true);
    assert.equal(isGridRow({ type: 'cemu-game' }), true);
    assert.equal(isGridRow({ type: 'dolphin-game' }), true);
    assert.equal(isGridRow({ type: 'duckstation-game' }), true);
    assert.equal(isGridRow({ type: 'unified' }), false);
    assert.equal(isGridRow({ type: 'retro-system' }), false);
    assert.equal(isGridRow({ type: 'recent' }), false);
});

// The gamesViewMode toggle: `filteredGamesRows()` puts an explicit `row.grid` boolean on the
// rows — `isGridRow()` reads it, the override in both directions (grid -> list AND unified list -> grid).
test('isGridRow — a row.grid set at render time explicitly overrides the default', () => {
    assert.equal(isGridRow({ type: 'game', grid: false }), false);
    assert.equal(isGridRow({ type: 'favorite', grid: false }), false);
    assert.equal(isGridRow({ type: 'ryujinx-game', grid: false }), false);
    assert.equal(isGridRow({ type: 'unified', grid: true }), true);
});

// Warning about flatpak emulator ROM folders the sandbox cannot see.
test('romAccessWarningHtml — everything in ALL, only its own on a chip, escaped; empty → ""', () => {
    const { tr } = requireRenderer('i18n/i18n.js');
    const hidden = [
        { source: 'pcsx2', name: 'PCSX2', dir: '/mnt/<ps2>' },
        { source: 'dolphin', name: 'Dolphin', dir: '/mnt/wii' },
    ];
    const all = romAccessWarningHtml(hidden, 'all');
    assert.match(all, /PCSX2[^<]*\/mnt\/&lt;ps2&gt;/);
    assert.match(all, /Dolphin/);
    assert.ok(all.includes(tr('games.romAccessHint')));
    const one = romAccessWarningHtml(hidden, 'dolphin');
    assert.doesNotMatch(one, /PCSX2/);
    assert.match(one, /Dolphin/);
    assert.equal(romAccessWarningHtml(hidden, 'steam'), '');
    assert.equal(romAccessWarningHtml([], 'all'), '');
    assert.equal(romAccessWarningHtml(null, 'all'), '');
});
