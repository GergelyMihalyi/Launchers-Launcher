'use strict';

// renderer/setup-wizard/setup-wizard.js — the `wizStepInfo` (pure step meta) + `wizStepFrom` (skipping) + `wizListNote` (tr key)
// helpers. `wizStepInfo` does NOT call `tr()` (the renderer's `wizStepLabel` resolves the
// label) — so the module can be required on its own without i18n.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const {
    wizStepInfo, wizStepFrom, wizListNote, WIZ_SEQ, WIZ_REAL,
} = requireRenderer('setup-wizard/setup-wizard.js');

test('WIZ_SEQ — welcome + 7 real steps (language, keyboard layout, launchers, game folder first) + button layout + done', () => {
    assert.deepEqual(WIZ_SEQ, ['welcome', 'language', 'keyboard', 'launchers', 'games', 'monitor', 'sink', 'controller', 'controls', 'done']);
    assert.deepEqual(WIZ_REAL, ['language', 'keyboard', 'launchers', 'games', 'monitor', 'sink', 'controller']);
});

test('wizStepInfo — the frame steps have no counter', () => {
    assert.equal(wizStepInfo(0).id, 'welcome');
    assert.equal(wizStepInfo(0).counter, '');
    assert.equal(wizStepInfo(8).id, 'controls');
    assert.equal(wizStepInfo(8).counter, '');
    assert.equal(wizStepInfo(9).id, 'done');
    assert.equal(wizStepInfo(9).counter, '');
});

test('wizStepInfo — the real steps get a "k / 7" counter', () => {
    assert.equal(wizStepInfo(1).id, 'language');
    assert.equal(wizStepInfo(1).counter, '1 / 7');
    assert.equal(wizStepInfo(2).id, 'keyboard');
    assert.equal(wizStepInfo(2).counter, '2 / 7');
    assert.equal(wizStepInfo(4).id, 'games');
    assert.equal(wizStepInfo(4).counter, '4 / 7');
    assert.equal(wizStepInfo(7).id, 'controller');
    assert.equal(wizStepInfo(7).counter, '7 / 7');
});

test('wizStepInfo — a skipped step is not counted', () => {
    assert.equal(wizStepInfo(5, ['games']).id, 'monitor');
    assert.equal(wizStepInfo(5, ['games']).counter, '4 / 6');
    assert.equal(wizStepInfo(7, ['games']).counter, '6 / 6');
});

test('wizStepFrom — steps over the skipped steps both ways, clamps at the ends', () => {
    assert.equal(WIZ_SEQ[wizStepFrom(3, 1)], 'games');
    assert.equal(WIZ_SEQ[wizStepFrom(3, 1, ['games'])], 'monitor');
    assert.equal(WIZ_SEQ[wizStepFrom(5, -1, ['games'])], 'launchers');
    assert.equal(wizStepFrom(0, -1), 0);
    assert.equal(wizStepFrom(WIZ_SEQ.length - 1, 1), WIZ_SEQ.length - 1);
});

test('wizStepInfo — index clamp outside the range', () => {
    assert.equal(wizStepInfo(-3).id, 'welcome');
    assert.equal(wizStepInfo(99).id, 'done');
});

test('wizListNote — an empty string for the launchers step (no empty/fail note)', () => {
    assert.equal(wizListNote('launchers', { builtins: [] }), '');
});

test('wizListNote — there is an item -> empty (no explanatory line)', () => {
    assert.equal(wizListNote('monitor', { monitors: [{ name: 'DP-1' }], monitorsOk: true }), '');
    assert.equal(wizListNote('sink', { sinks: [{ name: 's1' }] }), '');
});

test('wizListNote — empty list + successful/failed query -> the matching tr key', () => {
    assert.equal(wizListNote('monitor', { monitors: [], monitorsOk: true }), 'wizard.noteMonitorEmpty');
    assert.equal(wizListNote('monitor', { monitors: [], monitorsOk: false }), 'wizard.noteMonitorFail');
    assert.equal(wizListNote('sink', { sinks: [], sinksOk: false }), 'wizard.noteSinkFail');
    assert.equal(wizListNote('controller', { controllers: [], controllersOk: true }), 'wizard.noteControllerEmpty');
});

test('wizListNote — an empty string for the welcome / done / theme / language step', () => {
    assert.equal(wizListNote('welcome', {}), '');
    assert.equal(wizListNote('done', {}), '');
    assert.equal(wizListNote('theme', { themes: [] }), '');
    assert.equal(wizListNote('language', {}), '');
    assert.equal(wizListNote('monitor', undefined), 'wizard.noteMonitorEmpty');
});
