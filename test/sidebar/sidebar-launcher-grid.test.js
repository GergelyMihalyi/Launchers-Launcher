'use strict';

// renderer/sidebar/sidebar-launcher-grid.js — the pure parts: the launcher grid's lines (groups closed by a "＋" tile, wrapped at
// SB_GRID_COLS), the grid step (▲▼ keep the column / clamp, ◀ off the left edge = false), the anchored popup's position.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { sidebarGridLines, sidebarGridStep, sidebarPopupPosition } = requireRenderer('sidebar/sidebar-launcher-grid.js');

const L = (id, category) => ({ id, category });
const groups = [{ category: 'launcher' }, { category: 'emulator' }];

test('sidebarGridLines — per group: its launchers + a closing "＋", wrapped at the column count', () => {
    const list = [L('a', 'launcher'), L('b', 'launcher'), L('c', 'emulator'), L('x', 'media')];
    const lines = sidebarGridLines(groups, list, 2);
    assert.deepEqual(lines.map((l) => [l.group, l.first, l.tiles.map((t) => (t.type === 'add' ? '+' : t.launcher.id))]), [
        [0, true, ['a', 'b']], [0, false, ['+']], [1, true, ['c', '+']],
    ]);
    // an empty group still has its "＋"
    assert.deepEqual(sidebarGridLines([{ category: 'media' }], [], 5)[0].tiles.map((t) => t.type), ['add']);
});

test('sidebarGridStep — ◀▶ inside the line, ◀ off the left edge = false, ▶ past the end = null', () => {
    const lines = sidebarGridLines(groups, [L('a', 'launcher'), L('b', 'launcher'), L('c', 'emulator')], 5);
    assert.deepEqual(sidebarGridStep(lines, { line: 0, col: 0 }, 1, 0), { line: 0, col: 1 });
    assert.equal(sidebarGridStep(lines, { line: 0, col: 0 }, -1, 0), false);
    assert.equal(sidebarGridStep(lines, { line: 0, col: 2 }, 1, 0), null);
});

test('sidebarGridStep — ▲▼ across lines and groups keep the column, clamped to a shorter line; past the ends = null', () => {
    const lines = sidebarGridLines(groups, [L('a', 'launcher'), L('b', 'launcher'), L('c', 'emulator')], 5);
    assert.deepEqual(sidebarGridStep(lines, { line: 0, col: 2 }, 0, 1), { line: 1, col: 1 });
    assert.deepEqual(sidebarGridStep(lines, { line: 1, col: 0 }, 0, -1), { line: 0, col: 0 });
    assert.equal(sidebarGridStep(lines, { line: 1, col: 0 }, 0, 1), null);
    assert.equal(sidebarGridStep(lines, { line: 0, col: 0 }, 0, -1), null);
    assert.equal(sidebarGridStep([], { line: 0, col: 0 }, -1, 0), false);
});

test('sidebarPopupPosition — right of the card when it fits, else left; kept on screen vertically', () => {
    const vp = { width: 1920, height: 1080 };
    assert.deepEqual(sidebarPopupPosition({ left: 184, right: 474, top: 184 }, vp, 16), { x: 498, y: 232 });
    assert.deepEqual(sidebarPopupPosition({ left: 1500, right: 1790, top: 184 }, vp, 16), { x: 956, y: 232 });
    assert.equal(sidebarPopupPosition({ left: 184, right: 474, top: 900 }, vp, 16).y, 1080 - 26 * 16);
});
