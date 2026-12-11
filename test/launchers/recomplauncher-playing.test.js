'use strict';

// lib/launchers/recomplauncher-playing.js — is a RecompLauncher game running: a fresh marker under `<root>/playing`.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const { recompGameRunning, MARKER_FRESH_MS } = require('../../lib/launchers/recomplauncher-playing.js');

test('no `playing` folder / an empty one → no game running', () => {
    const root = tmpDir('gl-recomp-playing-');
    assert.equal(recompGameRunning(root), false);
    fs.mkdirSync(path.join(root, 'playing'));
    assert.equal(recompGameRunning(root), false);
});

test('a fresh marker (written at the start, touched every 20 s) → running; a stale one (a killed RecompLauncher) → not', () => {
    const root = tmpDir('gl-recomp-playing-');
    const marker = writeFile(root, 'playing/heylisten', '4242');
    const { mtimeMs } = fs.statSync(marker);
    assert.equal(recompGameRunning(root, mtimeMs + 1000), true);
    assert.equal(recompGameRunning(root, mtimeMs + MARKER_FRESH_MS + 1), false);
});

test('a folder inside `playing` is no marker', () => {
    const root = tmpDir('gl-recomp-playing-');
    fs.mkdirSync(path.join(root, 'playing', 'odd'), { recursive: true });
    assert.equal(recompGameRunning(root), false);
});
