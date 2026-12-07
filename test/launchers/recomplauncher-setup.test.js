'use strict';

// lib/launchers/recomplauncher-setup.js — RecompLauncher's sure "not set up" verdict (its Easy Setup asks for the game files first).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { tmpDir, writeFile, mkdirp } = require('../helpers/fs.js');
const { recompNeedsSetup, needsSetupVerdict, mainInput } = require('../../lib/launchers/recomplauncher-setup.js');
const { setupProfileOf } = require('../../lib/launchers/recomplauncher-library.js');

// The TotK Recomp's catalog profile as it was on the machine (2026-12-06): the dump, its update, the shared keys, an optional firmware.
const TOTK_PROFILE = {
    format: 1,
    inputs: [
        { id: 'game', role: 'game', label: 'Base game', formats: [{ type: 'file', extensions: ['xci', 'nsp'] }] },
        { id: 'update', role: 'update', label: 'Update', formats: [{ type: 'file', extensions: ['nsp'] }] },
        { id: 'keys', role: 'key', label: 'prod.keys', shared: 'switch.prod-keys' },
        { id: 'firmware', role: 'other', label: 'Firmware', optional: true, formats: [{ type: 'folder' }] },
    ],
};
const profile = (p = TOTK_PROFILE) => setupProfileOf(p);
const GAME = { id: 'totk-pc-recomp', tag: 'v0.5.1', path: '/g/totk' };

test('setupProfileOf — format, the old `game` block, the inputs\' deciding fields; `role` defaults to game; not an object → null', () => {
    assert.deepEqual(profile(), {
        format: 1, hasGame: false,
        inputs: [
            { id: 'game', role: 'game', optional: false, shared: '', into: '' },
            { id: 'update', role: 'update', optional: false, shared: '', into: '' },
            { id: 'keys', role: 'key', optional: false, shared: 'switch.prod-keys', into: '' },
            { id: 'firmware', role: 'other', optional: true, shared: '', into: '' },
        ],
    });
    assert.deepEqual(setupProfileOf({ format: 1, game: { kind: 'file' }, inputs: [{ id: 'x' }, null, { role: 'game' }] }),
        { format: 1, hasGame: true, inputs: [{ id: 'x', role: 'game', optional: false, shared: '', into: '' }] });
    for (const bad of [null, 'x', [], 3]) assert.equal(setupProfileOf(bad), null);
});

test('mainInput — the first picked input with role game, else the first picked one (not shared / runtime / update / key)', () => {
    assert.equal(mainInput(profile()).id, 'game');
    const p = setupProfileOf({ format: 1, inputs: [{ id: 'k', role: 'key' }, { id: 'd', role: 'disc' }, { id: 'g2', role: 'game' }] });
    assert.equal(mainInput(p).id, 'g2');
    assert.equal(mainInput(setupProfileOf({ format: 1, inputs: [{ id: 'u', role: 'update' }, { id: 'd', role: 'disc' }] })).id, 'd');
    assert.equal(mainInput(setupProfileOf({ format: 1, inputs: [{ id: 's', role: 'game', shared: 'x' }] })), null);
});

test('needsSetupVerdict — the sure case: Easy Setup, required copy never picked, never set up', () => {
    assert.equal(needsSetupVerdict(GAME, profile()), true, 'the TotK case on the machine');
    assert.equal(needsSetupVerdict({ ...GAME, setup_inputs: {} }, profile()), true);
    assert.equal(needsSetupVerdict({ ...GAME, mode: 'easy' }, profile()), true);
});

test('needsSetupVerdict — anything it cannot be sure of is "not known" (false)', () => {
    const cases = {
        'Skip Easy Setup': [{ ...GAME, mode: 'own' }, profile()],
        'set up on a release': [{ ...GAME, set_up: 'v0.5.0' }, profile()],
        'a file was picked': [{ ...GAME, setup_inputs: { game: '/d/totk.xci' } }, profile()],
        'an older launcher\'s setup': [{ ...GAME, upgrade: { inputs_ready: true } }, profile()],
        'a build brought along': [{ ...GAME, files_in_place: true }, profile()],
        'the old game block': [GAME, setupProfileOf({ ...TOTK_PROFILE, game: { kind: 'file' } })],
        'another format': [GAME, setupProfileOf({ ...TOTK_PROFILE, format: 2 })],
        'optional copy': [GAME, setupProfileOf({ format: 1, inputs: [{ id: 'game', role: 'game', optional: true }] })],
        'may be in place (`into`)': [GAME, setupProfileOf({ format: 1, inputs: [{ id: 'game', role: 'game', into: 'romfs' }] })],
        'not an Easy Setup role': [GAME, setupProfileOf({ format: 1, inputs: [{ id: 'f', role: 'other' }] })],
        'no inputs': [GAME, setupProfileOf({ format: 1 })],
        'no profile': [GAME, null],
        'no game': [null, profile()],
    };
    for (const [why, [game, p]] of Object.entries(cases)) assert.equal(needsSetupVerdict(game, p), false, why);
});

function fixture({ game = {}, catalogProfile = TOTK_PROFILE, ownProfile, folderFiles = [] } = {}) {
    const root = tmpDir('recomp-setup-');
    const dir = path.join(root, 'Library', 'totk-pc-recomp');
    mkdirp(dir);
    writeFile(root, 'library.json', JSON.stringify({ installed: { 'totk-pc-recomp': { ...GAME, path: dir, ...game } } }));
    writeFile(root, 'cache/pc-catalog.json', JSON.stringify({ apps: [{ id: 'totk-pc-recomp', name: 'TotK Recomp', launcher: catalogProfile }] }));
    if (ownProfile !== undefined) writeFile(dir, 'recomplauncher.json', typeof ownProfile === 'string' ? ownProfile : JSON.stringify(ownProfile));
    for (const f of folderFiles) writeFile(dir, f, '');
    return root;
}

test('recompNeedsSetup — from its library.json + the catalog copy of the profile', () => {
    assert.equal(recompNeedsSetup(fixture(), 'totk-pc-recomp'), true);
    assert.equal(recompNeedsSetup(fixture({ game: { mode: 'own' } }), 'totk-pc-recomp'), false);
    assert.equal(recompNeedsSetup(fixture(), 'not-installed'), false);
    assert.equal(recompNeedsSetup(fixture(), '../x'), false, 'not a recomp id');
    assert.equal(recompNeedsSetup(fixture(), 'totk-pc-recomp--part'), false, 'one game of several: not read here');
    assert.equal(recompNeedsSetup(tmpDir('recomp-setup-none-'), 'totk-pc-recomp'), false, 'no library.json');
    assert.equal(recompNeedsSetup(fixture({ game: { path: '/no/such/dir' } }), 'totk-pc-recomp'), false, 'the folder is gone');
});

test('recompNeedsSetup — the release\'s own profile file wins (format 1, a BOM read past); a broken one falls back to the catalog\'s', () => {
    const nothingAsked = { format: 1, inputs: [{ id: 'game', role: 'game', optional: true }] };
    assert.equal(recompNeedsSetup(fixture({ ownProfile: nothingAsked }), 'totk-pc-recomp'), false);
    assert.equal(recompNeedsSetup(fixture({ ownProfile: `﻿${JSON.stringify(nothingAsked)}` }), 'totk-pc-recomp'), false);
    assert.equal(recompNeedsSetup(fixture({ ownProfile: '{ broken' }), 'totk-pc-recomp'), true, 'falls back to the catalog profile');
    assert.equal(recompNeedsSetup(fixture({ ownProfile: { ...nothingAsked, format: 2 } }), 'totk-pc-recomp'), true);
    assert.equal(recompNeedsSetup(fixture({ catalogProfile: null }), 'totk-pc-recomp'), false, 'no profile at all: its built-in ones');
});

test('recompNeedsSetup — a release kept as an AppImage in the folder: its embedded profile is not read here → not known', () => {
    assert.equal(recompNeedsSetup(fixture({ folderFiles: ['TotK-0.5.1.AppImage'] }), 'totk-pc-recomp'), false);
});
