'use strict';

// lib/sidecars/tv-mode-enter.js — the `tvMode` config key → bin/tv-mode-enter.sh sidecar text.
// HOME is pointed at a temp directory BEFORE the `require` (like main-controller.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers/fs.js');

const TMP_HOME = tmpDir('gl-tvmode-');
process.env.HOME = TMP_HOME;
const tv = require('../../lib/sidecars/tv-mode-enter.js');

test('serialize — empty / missing tvMode -> empty string', () => {
    assert.equal(tv.serialize(undefined), '');
    assert.equal(tv.serialize(null), '');
    assert.equal(tv.serialize({}), '');
    assert.equal(tv.serialize({ closeFlatpak: [], closeNative: [], preCommands: [] }), '');
});

test('serialize — the three types in the correct line format, in order', () => {
    const body = tv.serialize({
        closeFlatpak: [{ id: 'com.google.Chrome' }, 'com.vscodium.codium'],
        closeNative: ['firefox', 'soffice'],
        preCommands: ['cd ~/x && ./y down'],
    });
    assert.equal(body,
        'flatpak com.google.Chrome\n'
        + 'flatpak com.vscodium.codium\n'
        + 'native firefox\n'
        + 'native soffice\n'
        + 'cmd cd ~/x && ./y down\n');
});

test('serialize — both a string and an object flatpak entry are fine; empty/bad dropped', () => {
    const body = tv.serialize({
        closeFlatpak: ['com.foo.Bar', { id: '  ' }, { missing: 'id' }, 42, { id: 'com.baz.Qux' }],
    });
    assert.equal(body, 'flatpak com.foo.Bar\nflatpak com.baz.Qux\n');
});

test('serialize — a hand-edited flatpak entry passes the UI rule: only an app id, never an option or a pattern', () => {
    const body = tv.serialize({
        closeFlatpak: ['--all', '-v', 'com.foo', 'com.foo.Bar baz', 'com.*.Bar', '../a.b.c', ' org.x.Y ', { id: '--help' }, 'a'.repeat(256) + '.b.c'],
    });
    assert.equal(body, 'flatpak org.x.Y\n');
});

test('serialize — the `pkill` field (if someone writes it in) is ignored', () => {
    const body = tv.serialize({ closeFlatpak: [{ id: 'com.visualstudio.code', pkill: 'vscode|VSCode' }] });
    assert.equal(body, 'flatpak com.visualstudio.code\n');
});

test('serialize — an entry containing a newline/CR is dropped (protecting the line format)', () => {
    const body = tv.serialize({
        closeNative: ['firefox\nrm -rf', 'ok'],
        preCommands: ['line1\nline2'],
    });
    assert.equal(body, 'native ok\n');
});

test('serialize — a hand-edited native entry passes the UI\'s rule: patterns / options / protected names dropped, long names cut to 15', () => {
    const body = tv.serialize({
        closeNative: ['.*', '-9', 'fire fox', 'bash', 'plasmashell', 'akonadi_birthdays', '  soffice.bin  '],
    });
    assert.equal(body, 'native akonadi_birthda\nnative soffice.bin\n');
});

test('nativeProcessName — plain names (cut to the kernel\'s 15-char comm); invalid vs protected', () => {
    assert.deepEqual(tv.nativeProcessName(' firefox '), { name: 'firefox' });
    assert.deepEqual(tv.nativeProcessName('Telegram'), { name: 'Telegram' });
    assert.deepEqual(tv.nativeProcessName('g++'), { name: 'g++' });
    assert.deepEqual(tv.nativeProcessName('kwin_wayland_wrapper'), { error: 'protected' }, 'cut to kwin_wayland_wr — protected');
    assert.deepEqual(tv.nativeProcessName('launchers-launcher-watcher.sh'), { error: 'protected' });
    assert.deepEqual(tv.nativeProcessName('MainThread'), { error: 'protected' }, 'every Node 24 process has this comm');
    for (const bad of ['', '   ', '.*', '^fire', '-TERM', 'a b', 'a/b', 'x|y', '$(id)', 42, null, 'x'.repeat(300)]) {
        assert.deepEqual(tv.nativeProcessName(bad), { error: 'invalid' }, String(bad));
    }
    for (const name of tv.PROTECTED_PROCESS_NAMES) {
        assert.ok(name.length <= tv.COMM_MAX, `${name}: a protected name is a 15-char comm`);
        assert.deepEqual(tv.nativeProcessName(name), { error: 'protected' }, name);
    }
});

test('writeSidecar — the file in the temp HOME, 0600', () => {
    const written = tv.writeSidecar({ closeNative: ['firefox'], preCommands: ['x'] });
    assert.equal(written, 'native firefox\ncmd x\n');
    assert.equal(fs.readFileSync(tv.sidecarPath(), 'utf8'), 'native firefox\ncmd x\n');
    assert.equal(fs.statSync(tv.sidecarPath()).mode & 0o777, 0o600, 'the sidecar is 0600 (the script runs the cmd lines)');
    assert.equal(tv.sidecarPath(), path.join(TMP_HOME, '.local', 'share', 'launchers-launcher-tvmode'));
    // empty tvMode -> empty file
    assert.equal(tv.writeSidecar({}), '');
    assert.equal(fs.readFileSync(tv.sidecarPath(), 'utf8'), '');
});
