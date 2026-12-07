'use strict';

// lib/emu-setup/emu-seed-templates.js — the starting configs: the version keys the emulators require, the first-run wizard off, player
// 1 on the first SDL pad, the pause chord, the game folders, the BIOS.

const test = require('node:test');
const assert = require('node:assert/strict');
const { duckstationSeed, pcsx2Seed, PAUSE_CHORD } = require('../../lib/emu-setup/emu-seed-templates.js');
const { iniValue } = require('../../lib/emu-config/ini-text.js');

test('duckstationSeed — settings version 3, no wizard, fullscreen, pad 1 = SDL-0, the game folders, the pause chord', () => {
    const text = duckstationSeed({ gameDirs: ['/g/psx'] });
    assert.equal(iniValue(text, 'Main', 'SettingsVersion'), '3');
    assert.equal(iniValue(text, 'Main', 'SetupWizardIncomplete'), 'false');
    assert.equal(iniValue(text, 'Main', 'StartFullscreen'), 'true');
    assert.equal(iniValue(text, 'GameList', 'RecursivePaths'), '/g/psx');
    assert.equal(iniValue(text, 'Pad1', 'Cross'), 'SDL-0/A');
    assert.equal(iniValue(text, 'Pad1', 'Type'), 'AnalogController');
    assert.match(text, new RegExp(`OpenPauseMenu = ${PAUSE_CHORD}`));
    assert.match(text, /OpenPauseMenu = Keyboard\/Escape/);
    assert.equal(iniValue(duckstationSeed({ gameDirs: [] }), 'GameList', 'RecursivePaths'), null, 'no folder → no [GameList]');
});

test('pcsx2Seed — settings version 1, the BIOS when known, PCSX2 face-button names, every game folder', () => {
    const text = pcsx2Seed({ gameDirs: ['/g/ps2'], bios: 'scph39001.bin' });
    assert.equal(iniValue(text, 'UI', 'SettingsVersion'), '1');
    assert.equal(iniValue(text, 'UI', 'SetupWizardIncomplete'), 'false');
    assert.equal(iniValue(text, 'Filenames', 'BIOS'), 'scph39001.bin');
    assert.equal(iniValue(text, 'Pad1', 'Cross'), 'SDL-0/FaceSouth');
    assert.equal(iniValue(text, 'InputSources', 'SDL'), 'true');
    assert.equal(iniValue(pcsx2Seed({ gameDirs: [], bios: null }), 'Filenames', 'BIOS'), null, 'no BIOS → PCSX2 asks itself');
});
