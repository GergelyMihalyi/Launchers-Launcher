'use strict';

// renderer/setup-wizard/wizard-games-folder.js — when the game folder step applies, and its folder rows.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { wizGamesRelevant, wizGamesFolders, WIZ_GAMES_SUB } = requireRenderer('setup-wizard/wizard-games-folder.js');

const emuSetup = {
    romRoot: '', suggested: { path: '/home/u/Emulation/roms', exists: true }, emulatorIds: ['duckstation', 'pcsx2', 'retroarch'],
};

test('wizGamesRelevant — only when a chosen launcher reads the game folder', () => {
    assert.equal(wizGamesRelevant(emuSetup, ['steam', 'duckstation']), true);
    assert.equal(wizGamesRelevant(emuSetup, ['retroarch']), true);
    assert.equal(wizGamesRelevant(emuSetup, ['steam', 'heroic']), false);
    assert.equal(wizGamesRelevant(null, ['duckstation']), false, 'the query failed → the step is skipped');
    assert.equal(wizGamesRelevant(emuSetup, undefined), false);
});

test('wizGamesFolders — the current, the suggested and the picked folder, each once', () => {
    assert.deepEqual(wizGamesFolders(emuSetup, null), [{ path: '/home/u/Emulation/roms', kind: 'found' }]);
    assert.deepEqual(wizGamesFolders({ ...emuSetup, suggested: { path: '/home/u/ROMs', exists: false } }, null),
        [{ path: '/home/u/ROMs', kind: 'new' }]);
    assert.deepEqual(wizGamesFolders({ ...emuSetup, romRoot: '/data/roms' }, '/mnt/games'), [
        { path: '/data/roms', kind: 'current' }, { path: '/home/u/Emulation/roms', kind: 'found' }, { path: '/mnt/games', kind: 'picked' },
    ]);
    assert.deepEqual(wizGamesFolders({ ...emuSetup, romRoot: '/home/u/Emulation/roms' }, '/home/u/Emulation/roms'),
        [{ path: '/home/u/Emulation/roms', kind: 'current' }]);
    assert.deepEqual(wizGamesFolders(null, null), []);
});

test('WIZ_GAMES_SUB — a sub-line key for every kind', () => {
    for (const kind of ['current', 'found', 'new', 'picked']) assert.match(WIZ_GAMES_SUB[kind], /^wizard\./);
});
