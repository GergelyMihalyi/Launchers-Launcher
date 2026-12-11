'use strict';

// lib/config/structured-prefs.js — the preferences with a shaped value: the main controller, the TV-mode lists, the seen tips, the
// per-game launch options. XDG_CONFIG_HOME is pointed at a temp directory BEFORE the `require` (like config.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTempConfigHome } = require('../helpers/fs.js');

const { reset } = useTempConfigHome('gl-prefs-');
const config = require('../../lib/config/config.js');
const sp = require('../../lib/config/structured-prefs.js');

test('getMainController — missing key / invalid MAC -> null', () => {
    reset();
    assert.equal(sp.getMainController(), null);
    config.set('mainController', { mac: 'not-a-mac', name: 'x' });
    assert.equal(sp.getMainController(), null);
});

test('setMainController — saves a valid MAC (uppercased), null deletes it', () => {
    reset();
    const saved = sp.setMainController({ mac: 'a0:ab:51:12:34:56', name: 'DualSense', type: 'dualsense' });
    assert.deepEqual(saved, { mac: 'A0:AB:51:12:34:56', name: 'DualSense', type: 'dualsense' });
    assert.deepEqual(sp.getMainController(), { mac: 'A0:AB:51:12:34:56', name: 'DualSense', type: 'dualsense' });
    assert.equal(sp.setMainController(null), null);
    assert.equal(sp.getMainController(), null);
    // invalid input -> null (no throw)
    assert.equal(sp.setMainController({ mac: 'xyz' }), null);
});

test('getTvMode — missing key: all three lists empty', () => {
    reset();
    assert.deepEqual(sp.getTvMode(), { closeFlatpak: [], closeNative: [], preCommands: [] });
});

test('setTvMode — field merge, array only; the other fields stay', () => {
    reset();
    assert.deepEqual(
        sp.setTvMode({ closeNative: ['firefox'] }),
        { closeFlatpak: [], closeNative: ['firefox'], preCommands: [] },
    );
    assert.deepEqual(
        sp.setTvMode({ preCommands: ['x down'] }),
        { closeFlatpak: [], closeNative: ['firefox'], preCommands: ['x down'] },
    );
    // a non-array value does not overwrite
    assert.deepEqual(
        sp.setTvMode({ closeNative: 'firefox' }),
        { closeFlatpak: [], closeNative: ['firefox'], preCommands: ['x down'] },
    );
});

test('getTvMode — a saved value of the wrong type -> empty lists (does not throw)', () => {
    reset();
    config.set('tvMode', { closeFlatpak: 'not-an-array', closeNative: null });
    assert.deepEqual(sp.getTvMode(), { closeFlatpak: [], closeNative: [], preCommands: [] });
});

// seenTips — the first-use tips.

test('get/setSeenTips — short string identifiers, without duplicates; bad input an empty list', () => {
    reset();
    assert.deepEqual(sp.getSeenTips(), []);
    assert.deepEqual(sp.setSeenTips(['home', 'home', 5, '', 'gamesPanel', 'x'.repeat(41)]), ['home', 'gamesPanel']);
    assert.deepEqual(sp.getSeenTips(), ['home', 'gamesPanel']);
    assert.deepEqual(sp.setSeenTips([]), []);
    assert.deepEqual(sp.setSeenTips('not-an-array'), []);
});

// gameLaunchOptions — per-game launch options (lib/launch/launch-options.js).

test('set/getGameLaunchOption — interpretable text saved (normalized), empty deletes, forbidden rejected', () => {
    reset();
    assert.equal(sp.getGameLaunchOption('pcsx2-game-g1'), '');
    assert.deepEqual(sp.setGameLaunchOption('pcsx2-game-g1', '  MANGOHUD=1 --x  '), { ok: true, text: 'MANGOHUD=1 --x' });
    assert.equal(sp.getGameLaunchOption('pcsx2-game-g1'), 'MANGOHUD=1 --x');
    assert.equal(sp.setGameLaunchOption('pcsx2-game-g1', 'LD_PRELOAD=/x').ok, false);
    assert.equal(sp.getGameLaunchOption('pcsx2-game-g1'), 'MANGOHUD=1 --x'); // the forbidden one did not overwrite
    assert.equal(sp.setGameLaunchOption('', '--x').ok, false);
    assert.deepEqual(sp.setGameLaunchOption('pcsx2-game-g1', ''), { ok: true, text: '' });
    assert.equal(sp.getGameLaunchOption('pcsx2-game-g1'), '', 'cleared');
});
