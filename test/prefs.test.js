'use strict';

// lib/prefs.js — the validated preference readers/writers (on top of lib/config/config.js).
// XDG_CONFIG_HOME is pointed at a temp directory BEFORE the `require` (like config.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, useTempConfigHome, writeRawConfigKey } = require('./helpers/fs.js');

const { reset } = useTempConfigHome('gl-prefs-');
const config = require('../lib/config/config.js');
const prefs = require('../lib/prefs.js');

test('getFeedback — missing key: sound/rumble/motion ON, contrast OFF', () => {
    reset();
    assert.deepEqual(prefs.getFeedback(),
        { sound: true, rumble: true, motion: true, contrast: false, slowRepeat: false, screenReader: false });
});

test('setFeedback — field merge, boolean only; the other fields stay', () => {
    reset();
    assert.deepEqual(prefs.PREFS.feedback.set({ sound: false }),
        { sound: false, rumble: true, motion: true, contrast: false, slowRepeat: false, screenReader: false });
    assert.deepEqual(prefs.PREFS.feedback.set({ contrast: true, slowRepeat: false, screenReader: false }),
        { sound: false, rumble: true, motion: true, contrast: true, slowRepeat: false, screenReader: false });
    // a non-boolean value does not overwrite
    assert.deepEqual(prefs.PREFS.feedback.set({ sound: 'igen' }),
        { sound: false, rumble: true, motion: true, contrast: true, slowRepeat: false, screenReader: false });
});

test('launcherStayOpen — one boolean per launcher that may outlive its game (RecompLauncher), default false; field merge', () => {
    reset();
    assert.deepEqual(prefs.getLauncherStayOpen(), { recomplauncher: false });
    assert.deepEqual(prefs.PREFS.launcherStayOpen.set({ recomplauncher: true }), { recomplauncher: true });
    // an unknown launcher / a non-boolean value is not stored
    assert.deepEqual(prefs.PREFS.launcherStayOpen.set({ heroic: true, recomplauncher: 'nem' }), { recomplauncher: true });
    assert.deepEqual(prefs.getLauncherStayOpen(), { recomplauncher: true });
});

test('getLanguage / setLanguage — whitelist, default hu', () => {
    reset();
    assert.equal(prefs.getLanguage(), 'hu');
    assert.equal(prefs.setLanguage('en'), 'en');
    assert.equal(prefs.getLanguage(), 'en');
    // unknown -> hu
    assert.equal(prefs.setLanguage('de'), 'hu');
    assert.equal(prefs.getLanguage(), 'hu');
    // a config broken by hand
    writeRawConfigKey(config.CONFIG_FILE, 'language', 42);
    assert.equal(prefs.getLanguage(), 'hu');
});

test('getUiScale / setUiScale — whitelist, default normal', () => {
    reset();
    assert.equal(prefs.PREFS.uiScale.get(), 'normal');
    assert.equal(prefs.PREFS.uiScale.set('large'), 'large');
    assert.equal(prefs.PREFS.uiScale.get(), 'large');
    assert.equal(prefs.PREFS.uiScale.set('huge'), 'normal'); // unknown -> normal
    assert.equal(prefs.PREFS.uiScale.get(), 'normal');
    writeRawConfigKey(config.CONFIG_FILE, 'uiScale', ['array']);
    assert.equal(prefs.PREFS.uiScale.get(), 'normal');
});

test('getControllerAutostart — true for a missing key (default behavior)', () => {
    reset();
    assert.equal(prefs.getControllerAutostart(), true);
});

test('setControllerAutostart — sets it to false and back', () => {
    reset();
    assert.equal(prefs.PREFS.controllerAutostart.set(false), false);
    assert.equal(prefs.getControllerAutostart(), false);
    assert.equal(prefs.PREFS.controllerAutostart.set(true), true);
    assert.equal(prefs.getControllerAutostart(), true);
});

test('getAlwaysOnTop — true for a missing key (default behavior)', () => {
    reset();
    assert.equal(prefs.getAlwaysOnTop(), true);
});

test('setAlwaysOnTop — sets it to false and back', () => {
    reset();
    assert.equal(prefs.PREFS.alwaysOnTop.set(false), false);
    assert.equal(prefs.getAlwaysOnTop(), false);
    assert.equal(prefs.PREFS.alwaysOnTop.set(true), true);
    assert.equal(prefs.getAlwaysOnTop(), true);
});

test('getStartWithSystem — false for a missing key (opt-in default behavior)', () => {
    reset();
    assert.equal(prefs.getStartWithSystem(), false);
});

test('setStartWithSystem — sets it to true and back', () => {
    reset();
    assert.equal(prefs.PREFS.startWithSystem.set(true), true);
    assert.equal(prefs.getStartWithSystem(), true);
    assert.equal(prefs.PREFS.startWithSystem.set(false), false);
    assert.equal(prefs.getStartWithSystem(), false);
});

test('getCoverDownload — true for a missing key (default behavior)', () => {
    reset();
    assert.equal(prefs.getCoverDownload(), true);
});

test('setCoverDownload — sets it to false and back', () => {
    reset();
    assert.equal(prefs.PREFS.coverDownload.set(false), false);
    assert.equal(prefs.getCoverDownload(), false);
    assert.equal(prefs.PREFS.coverDownload.set(true), true);
    assert.equal(prefs.getCoverDownload(), true);
});

test('numeric selectors — for a missing key the value hardwired before the switch', () => {
    reset();
    assert.equal(prefs.PREFS.idleTimeout.get(), 3);
    assert.equal(prefs.PREFS.volumeStep.get(), 5);
    assert.equal(prefs.getVolumeMax(), 100);
    assert.equal(prefs.PREFS.tvExitHold.get(), 5);
});

test('numeric selectors — whitelist: a valid value is saved, unknown / string → default', () => {
    reset();
    assert.equal(prefs.PREFS.idleTimeout.set(0), 0);
    assert.equal(prefs.PREFS.idleTimeout.get(), 0);
    assert.equal(prefs.PREFS.idleTimeout.set(7), 3);
    assert.equal(prefs.PREFS.volumeStep.set(10), 10);
    assert.equal(prefs.PREFS.volumeStep.set('10'), 5);
    assert.equal(prefs.PREFS.volumeMax.set(70), 70);
    assert.equal(prefs.getVolumeMax(), 70);
    assert.equal(prefs.PREFS.tvExitHold.set(8), 8);
    // TV-mode exit has no "off" value (it is the only controller exit path).
    assert.equal(prefs.PREFS.tvExitHold.set(0), 5);
    assert.ok(!prefs.TV_EXIT_HOLDS.includes(0));
});

// --- brightness / night mode + idle sleep / disconnect ---

test('brightness / night mode / idle sleep / disconnect — all 0 (off) by default', () => {
    reset();
    assert.equal(prefs.PREFS.screenDim.get(), 0);
    assert.equal(prefs.PREFS.nightMode.get(), 0);
    assert.equal(prefs.PREFS.autoSuspend.get(), 0);
    assert.equal(prefs.PREFS.idleDisconnect.get(), 0);
});

test('brightness / night mode / idle sleep / disconnect — whitelist', () => {
    reset();
    assert.equal(prefs.PREFS.screenDim.set(40), 40);
    assert.equal(prefs.PREFS.screenDim.get(), 40);
    assert.equal(prefs.PREFS.screenDim.set(100), 0); // full blackout cannot be chosen
    assert.equal(prefs.PREFS.nightMode.set(2), 2);
    assert.equal(prefs.PREFS.nightMode.set(3), 0);
    assert.equal(prefs.PREFS.autoSuspend.set(120), 120);
    assert.equal(prefs.PREFS.autoSuspend.set(5), 0);
    assert.equal(prefs.PREFS.idleDisconnect.set(20), 20);
    assert.equal(prefs.PREFS.idleDisconnect.set('20'), 0);
});

test('getDoNotDisturb — true for a missing key; set false/true', () => {
    reset();
    assert.equal(prefs.getDoNotDisturb(), true);
    assert.equal(prefs.PREFS.doNotDisturb.set(false), false);
    assert.equal(prefs.getDoNotDisturb(), false);
    assert.equal(prefs.PREFS.doNotDisturb.set(true), true);
});

test('playtimeReminder — whitelisted hour counts, default 0 (off)', () => {
    reset();
    assert.equal(prefs.PREFS.playtimeReminder.get(), 0);
    assert.equal(prefs.PREFS.playtimeReminder.set(3), 3);
    assert.equal(prefs.PREFS.playtimeReminder.get(), 3);
    assert.equal(prefs.PREFS.playtimeReminder.set(9), 0); // not allowed → default
});
