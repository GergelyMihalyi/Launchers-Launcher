'use strict';

// renderer/sidebar/sidebar-menu.js — the pure parts: the L2/R2 section step, the section icon ids shared with the main side.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { sidebarSectionStep, SB_SECTION_ICONS } = requireRenderer('sidebar/sidebar-menu.js');
const { SECTION_ICONS } = require('../../lib/launcher-list/launcher-list.js');

test('sidebarSectionStep — wraps both ways; an unknown current → the first', () => {
    const ids = ['games', 'launchers', 'media', 'section-a'];
    assert.equal(sidebarSectionStep('media', 1, ids), 'section-a');
    assert.equal(sidebarSectionStep('section-a', 1, ids), 'games');
    assert.equal(sidebarSectionStep('games', -1, ids), 'section-a');
    assert.equal(sidebarSectionStep('gone', 1, ids), 'games');
});

test('the section icon ids of the renderer and of lib/launcher-list/launcher-list.js are the same list', () => {
    assert.deepEqual(Object.keys(SB_SECTION_ICONS), SECTION_ICONS);
});
