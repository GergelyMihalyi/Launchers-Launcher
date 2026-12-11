'use strict';

// lib/ipc/prefs-ipc.js — the generic preference channel (get-pref / set-pref / pref-changed) + the synchronous boot state.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTempConfigHome } = require('../helpers/fs.js');
const { fakeIpcMain, fakeLog } = require('../helpers/ipc.js');

const { reset } = useTempConfigHome('gl-prefsipc-');
const prefs = require('../../lib/prefs.js');
const { registerPrefsIpc } = require('../../lib/ipc/prefs-ipc.js');

function setup(over = {}) {
    const ipcMain = fakeIpcMain();
    const sent = [];
    registerPrefsIpc({
        ipcMain, prefs, log: fakeLog(), sendToRenderer: (ch, p) => sent.push([ch, p]),
        mainController: { writeSidecar: () => {} }, autostart: { writeSidecar: () => {} },
        xdgAutostart: { writeAutostartEntry: () => {}, removeAutostartEntry: () => {} },
        repoRoot: '/repo', stopDoNotDisturb: () => {},
        safeModeReason: null, configRecovery: null,
        ...over,
    });
    return { ipcMain, sent };
}

test('set-pref / get-pref — a valid value → pref-changed ok with the stored value; an invalid one → the default', () => {
    reset();
    const { ipcMain, sent } = setup();
    ipcMain.send('set-pref', { key: 'language', value: 'en' });
    assert.deepEqual(sent.pop(), ['pref-changed', { key: 'language', ok: true, value: 'en' }]);
    assert.equal(ipcMain.invoke('get-pref', 'language'), 'en');
    ipcMain.send('set-pref', { key: 'language', value: 'klingon' });
    assert.deepEqual(sent.pop(), ['pref-changed', { key: 'language', ok: true, value: 'hu' }]);
    ipcMain.send('set-pref', { key: 'volumeStep', value: 10 });
    assert.deepEqual(sent.pop(), ['pref-changed', { key: 'volumeStep', ok: true, value: 10 }]);
    ipcMain.send('set-pref', { key: 'gamesViewMode', value: { id: 'steam', mode: 'list' } });
    assert.equal(sent.pop()[1].value.steam, 'list');
});

test('set-pref / get-pref — an unknown key (or `__proto__`) is refused: get throws, set is dropped with a warning', () => {
    reset();
    const log = fakeLog();
    const { ipcMain, sent } = setup({ log });
    assert.throws(() => ipcMain.invoke('get-pref', 'nope'), /unknown preference/);
    assert.throws(() => ipcMain.invoke('get-pref', '__proto__'), /unknown preference/);
    ipcMain.send('set-pref', { key: 'constructor', value: 1 });
    ipcMain.send('set-pref', null);
    assert.equal(sent.length, 0);
    assert.equal(log.lines.filter((l) => l.startsWith('WARN')).length, 2);
});

test('set-pref — the side effects run with the stored value (sidecars, XDG autostart, do-not-disturb stop)', () => {
    reset();
    const calls = [];
    const { ipcMain } = setup({
        mainController: { writeSidecar: (mac) => calls.push(['mc', mac]) },
        autostart: { writeSidecar: (v) => calls.push(['autostart', v]) },
        xdgAutostart: { writeAutostartEntry: (root) => calls.push(['xdg+', root]), removeAutostartEntry: () => calls.push(['xdg-']) },
        stopDoNotDisturb: () => calls.push(['dnd-stop']),
        onSteamEnvChanged: () => calls.push(['steam-env']),
    });
    ipcMain.send('set-pref', { key: 'mainController', value: { mac: 'aa:bb:cc:dd:ee:ff', name: 'Pad' } });
    ipcMain.send('set-pref', { key: 'controllerAutostart', value: false });
    ipcMain.send('set-pref', { key: 'startWithSystem', value: true });
    ipcMain.send('set-pref', { key: 'startWithSystem', value: false });
    ipcMain.send('set-pref', { key: 'doNotDisturb', value: true });
    ipcMain.send('set-pref', { key: 'doNotDisturb', value: false });
    ipcMain.send('set-pref', { key: 'protonDefaults', value: { fsr4: true } }); // → the Steam games' env files
    assert.deepEqual(calls, [['mc', 'AA:BB:CC:DD:EE:FF'], ['autostart', false], ['xdg+', '/repo'], ['xdg-'], ['dnd-stop'], ['steam-env']]);
});

test('set-pref — a write that throws → pref-changed ok:false with the stored (old) value, logged as an error', () => {
    reset();
    const log = fakeLog();
    const throwing = { ...prefs, PREFS: { ...prefs.PREFS, language: { get: () => 'hu', set: () => { throw new Error('disk full'); } } } };
    const { ipcMain, sent } = setup({ log, prefs: throwing });
    ipcMain.send('set-pref', { key: 'language', value: 'en' });
    assert.deepEqual(sent.pop(), ['pref-changed', { key: 'language', ok: false, value: 'hu' }]);
    assert.ok(log.lines.some((l) => l.startsWith('ERROR') && l.includes('disk full')));
});

test('set-pref — a side effect that throws takes the stored value back: "failed" and the config agree', () => {
    reset();
    const { ipcMain, sent } = setup({
        xdgAutostart: { writeAutostartEntry: () => { throw new Error('no ~/.config/autostart'); }, removeAutostartEntry: () => {} },
    });
    ipcMain.send('set-pref', { key: 'startWithSystem', value: true });
    assert.deepEqual(sent.pop(), ['pref-changed', { key: 'startWithSystem', ok: false, value: false }]);
    assert.equal(ipcMain.invoke('get-pref', 'startWithSystem'), false);
});

test('get-boot-state — sync: the safe-mode reason', () => {
    reset();
    assert.deepEqual(setup({ safeModeReason: 'env' }).ipcMain.sendSync('get-boot-state'), { safeMode: 'env', configRecovery: null });
    assert.deepEqual(setup().ipcMain.sendSync('get-boot-state'), { safeMode: null, configRecovery: null });
});

test('get-boot-state — a corrupt-config rescue is told once: the first read consumes it, the safe-mode reason stays', () => {
    reset();
    const { ipcMain } = setup({ safeModeReason: 'crashes', configRecovery: { backupDate: '2026-12-07' } });
    assert.deepEqual(ipcMain.sendSync('get-boot-state'), { safeMode: 'crashes', configRecovery: { backupDate: '2026-12-07' } });
    assert.deepEqual(ipcMain.sendSync('get-boot-state'), { safeMode: 'crashes', configRecovery: null }); // a renderer reload
});

test('registerPrefsIpc — configRecovery is a required dep (null = nothing to tell, a forgotten one throws at startup)', () => {
    assert.throws(() => setup({ configRecovery: undefined }), /configRecovery/);
});
