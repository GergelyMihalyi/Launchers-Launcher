'use strict';

// lib/emu-config/config-dir.js — a folder value of an emulator config → a host path.

const test = require('node:test');
const assert = require('node:assert/strict');
const { expandHome, resolveConfigDir } = require('../../lib/emu-config/config-dir.js');

test('expandHome — ~ and ~/… to the home folder', () => {
    assert.equal(expandHome('~', '/h'), '/h');
    assert.equal(expandHome('~/a/b', '/h'), '/h/a/b');
    assert.equal(expandHome('/abs', '/h'), '/abs');
});

test('resolveConfigDir — default, home, config-folder and relative values', () => {
    const r = (v) => resolveConfigDir(v, '/cfg', '/cfg/def', '/h');
    assert.equal(r(null), '/cfg/def');
    assert.equal(r(''), '/cfg/def');
    assert.equal(r('default'), '/cfg/def');
    assert.equal(r('~/saves'), '/h/saves');
    assert.equal(r(':/system'), '/cfg/system', 'RetroArch: `:` = the config folder');
    assert.equal(r('/abs/dir'), '/abs/dir');
    assert.equal(r('../../run/user/1000/doc/x'), '/run/user/1000/doc/x', 'relative to the config folder');
});
