'use strict';

// renderer/games-panel/games-panel-virtual.js — the windowed display of a long Games panel list / grid.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { virtualWindow, virtualPadding, virtualSlice, virtAttrs } = requireRenderer('games-panel/games-panel-virtual.js');

test('virtualWindow — a window around the focus, aligned to whole rows for a grid, clamped to the edges', () => {
    assert.deepEqual(virtualWindow(16000, 8000, 120, 1), { start: 7880, end: 8121 });
    const w = virtualWindow(16000, 8000, 120, 5);
    assert.equal(w.start % 5, 0);
    assert.equal((w.end - w.start) % 5, 0);
    assert.ok(w.start <= 8000 - 120 && w.end > 8000 + 120);
    assert.deepEqual(virtualWindow(16000, 0, 120, 5), { start: 0, end: 125 });
    const last = virtualWindow(16013, 16012, 120, 5);
    assert.equal(last.end, 16013); // the last, partial row is in too
    assert.equal(last.start % 5, 0);
    assert.deepEqual(virtualWindow(10, 3, 120, 4), { start: 0, end: 10 });
});

test('virtualPadding — the top/bottom padding replacing the space of the skipped rows (grid: whole rows)', () => {
    assert.deepEqual(virtualPadding(0, 125, 16000, 5, 220), { top: 0, bottom: Math.ceil((16000 - 125) / 5) * 220 });
    assert.deepEqual(virtualPadding(7880, 8125, 16000, 5, 220), { top: 1576 * 220, bottom: Math.ceil((16000 - 8125) / 5) * 220 });
    assert.deepEqual(virtualPadding(100, 200, 1000, 1, 43), { top: 4300, bottom: 34400 });
    assert.deepEqual(virtualPadding(50, 100, 1000, 5, 0), { top: 0, bottom: 0 }); // unknown row height
});

test('virtualSlice — null up to the threshold (the whole list is drawn); above it the window around the clamped focus', () => {
    assert.equal(virtualSlice(300, 10, 5, true), null);
    const list = virtualSlice(4500, 2000, 5, false);
    assert.deepEqual([list.start, list.end], [1880, 2121], 'a list ignores the grid columns');
    assert.deepEqual(list.virt, { start: 1880, end: 2121, total: 4500, top: 0, bottom: 0 }, 'no measured pitch yet → no padding');
    const grid = virtualSlice(4500, 99999, 5, true);
    assert.equal(grid.end, 4500);
    assert.equal(grid.start % 5, 0);
    assert.equal(virtAttrs(null), '');
    assert.match(virtAttrs(list.virt), /data-virt="1880,2121,4500"/);
});
