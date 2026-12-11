'use strict';

// lib/sidecars/autostart.js — the sidecar file of the "controllerAutostart" config key (towards the
// trigger chain, bin/launchers-launcher-bt-trigger.sh). HOME is pointed at a temp directory BEFORE the
// require, so writeSidecar does not write into the real ~/.local/share.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers/fs.js');

process.env.HOME = tmpDir('gl-autostart-');
const autostart = require('../../lib/sidecars/autostart.js');

function reset() {
    try { fs.rmSync(path.dirname(autostart.sidecarPath()), { recursive: true, force: true }); } catch (e) { /* noop */ }
}

// What the bt-trigger guard reads (`cat`): an empty file = a controller may start the launcher, `disabled` = it may not.
const content = () => fs.readFileSync(autostart.sidecarPath(), 'utf8');

test('writeSidecar(true) — empty file', () => {
    reset();
    assert.equal(autostart.writeSidecar(true), true);
    assert.equal(content(), '');
});

test('writeSidecar(false) — "disabled" content', () => {
    reset();
    assert.equal(autostart.writeSidecar(false), false);
    assert.equal(content(), 'disabled\n');
});

test('writeSidecar — enabled -> disabled -> enabled round trip; anything but `false` enables', () => {
    reset();
    autostart.writeSidecar(false);
    assert.equal(content(), 'disabled\n');
    autostart.writeSidecar(true);
    assert.equal(content(), '');
    assert.equal(autostart.writeSidecar(undefined), true);
    assert.equal(content(), '');
});
