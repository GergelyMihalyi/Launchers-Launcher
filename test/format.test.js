'use strict';

// Tests of renderer/format.js — the locale-independent clock / date / size / duration formatting and the search normalizer
// (deterministic, no ICU). `formatBytes`
// is covered with the game details facts in test/games-panel/games-panel-details-facts.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('./helpers/renderer-env.js');
const { formatClock, formatDate, formatDuration, normalizeSearchText } = requireRenderer('format.js');

test('formatClock — HH:MM, zero-padded', () => {
    assert.equal(formatClock(new Date(2026, 8, 7, 9, 5)), '09:05');
    assert.equal(formatClock(new Date(2026, 0, 1, 0, 0)), '00:00');
    assert.equal(formatClock(new Date(2026, 11, 31, 23, 59)), '23:59');
    assert.equal(formatClock(new Date(2026, 5, 15, 14, 32)), '14:32');
});

test('formatDate — "YYYY. MM. DD.", zero-padded month/day', () => {
    assert.equal(formatDate(new Date(2026, 8, 7)), '2026. 09. 07.');
    assert.equal(formatDate(new Date(2026, 0, 1)), '2026. 01. 01.');
    assert.equal(formatDate(new Date(2026, 11, 31)), '2026. 12. 31.');
});

test('formatDuration — "Xh Ym" / "Ym" / "0m", negative+NaN -> "0m"', () => {
    assert.equal(formatDuration(0), '0m');
    assert.equal(formatDuration(60000), '1m');
    assert.equal(formatDuration(45 * 60000), '45m');
    assert.equal(formatDuration(3600000), '1h 0m');
    assert.equal(formatDuration(3660000), '1h 1m');
    assert.equal(formatDuration(2 * 3600000 + 15 * 60000), '2h 15m');
    assert.equal(formatDuration(-5000), '0m');
    assert.equal(formatDuration(NaN), '0m');
    assert.equal(formatDuration('not a number'), '0m');
});

test('normalizeSearchText — lowercase, accent stripping, punctuation -> space, collapsed spaces', () => {
    assert.equal(normalizeSearchText('Zelda: Link\'s Awakening (USA)'), 'zelda link s awakening usa');
    assert.equal(normalizeSearchText('  Pokémon   ÖKÖR-űr  '), 'pokemon okor ur');
    assert.equal(normalizeSearchText('Crème BRÛLÉE!'), 'creme brulee');
    assert.equal(normalizeSearchText('Wi-Fi'), 'wi fi');
    assert.equal(normalizeSearchText(null), '');
    assert.equal(normalizeSearchText('!!!'), '');
});
