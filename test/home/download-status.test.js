'use strict';

// renderer/home/download-status.js — the header's download chips: the pure parts (which chips, the bar, the spoken label). The keyed
// DOM update runs in the e2e smoke (test/e2e/harness.js, "download chips").

const test = require('node:test');
const assert = require('node:assert/strict');

const { requireRenderer } = require('../helpers/renderer-env.js');
const { downloadChips, downloadBarWidth, downloadChipLabel, DOWNLOAD_CHIPS_MAX } = requireRenderer('home/download-status.js');
const { setActiveLanguage } = requireRenderer('i18n/i18n.js');

const item = (over = {}) => ({ id: 'retroarch', kind: 'install', name: 'RetroArch', icon: '', pct: null, state: 'active', ...over });

test('downloadChips — the main side\'s order, at most 3, the rest counted; junk dropped', () => {
    const items = ['a', 'b', 'c', 'd', 'e'].map((id) => item({ id }));
    assert.equal(DOWNLOAD_CHIPS_MAX, 3);
    const { shown, more } = downloadChips(items);
    assert.deepEqual(shown.map((it) => it.id), ['a', 'b', 'c']);
    assert.equal(more, 2);
    assert.deepEqual(downloadChips([null, { id: '' }, item({ id: 'x' })]), { shown: [item({ id: 'x' })], more: 0 });
    assert.deepEqual(downloadChips(undefined), { shown: [], more: 0 });
});

test('downloadBarWidth — the % when known; done = full; failed without a % = full (in the warning colour); else the sliding bar', () => {
    assert.equal(downloadBarWidth(item({ pct: 42 })), 42);
    assert.equal(downloadBarWidth(item({ pct: 140 })), 100);
    assert.equal(downloadBarWidth(item({ pct: 30, state: 'done' })), 100);
    assert.equal(downloadBarWidth(item({ pct: 30, state: 'failed' })), 30);
    assert.equal(downloadBarWidth(item({ state: 'failed' })), 100);
    assert.equal(downloadBarWidth(item()), null);
});

test('downloadChipLabel — what and whose, + the % while it runs', () => {
    setActiveLanguage('en');
    assert.equal(downloadChipLabel(item({ pct: 42 })), 'Installing RetroArch, 42%');
    assert.equal(downloadChipLabel(item({ kind: 'covers', name: 'DuckStation' })), 'DuckStation: downloading covers');
    assert.equal(downloadChipLabel(item({ kind: 'update', pct: 80, state: 'done' })), 'Updating RetroArch');
    assert.equal(downloadChipLabel(item({ kind: 'details', name: '' })), 'retroarch: downloading game details');
    setActiveLanguage('hu');
    assert.equal(downloadChipLabel(item({ pct: 5 })), 'RetroArch telepítése, 5%');
});
