'use strict';

// renderer/games-panel/games-panel-render.js — the pure ROM access warning (the grid cells' helpers: games-panel-cells.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { romAccessWarningHtml } = requireRenderer('games-panel/games-panel-render.js');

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
