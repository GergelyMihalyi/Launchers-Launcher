'use strict';

// lib/launchers/duckstation-resources.js — DuckStation's resources folder of the found install: the candidate folders, the first one with a
// `gamedb.yaml`, the files read once per found location (a new location → read again).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers/fs.js');
const { createDuckstationResources } = require('../../lib/launchers/duckstation-resources.js');
const { DUCKSTATION_FLATPAK_ID: ID } = require('../../lib/launchers/duckstation-library.js');

test('dirs — both flatpak installations, each in the older and the AppImage-based layout, then the native ones', () => {
    const dirs = createDuckstationResources(ID).dirs('/h');
    const files = '/h/.local/share/flatpak/app/org.duckstation.DuckStation/current/active/files';
    assert.deepEqual(dirs.slice(0, 2), [`${files}/bin/resources`, `${files}/squashfs-root/usr/bin/resources`]);
    assert.ok(dirs.includes('/var/lib/flatpak/app/org.duckstation.DuckStation/current/active/files/squashfs-root/usr/bin/resources'));
    assert.ok(dirs.includes('/usr/share/duckstation/resources'));
});

test('gameDbText / gameDbFile — cached per found location; a folder found earlier in the order → read again; none → null / empty', () => {
    const home = tmpDir('gl-ds-res-');
    const files = path.join(home, '.local', 'share', 'flatpak', 'app', ID, 'current', 'active', 'files');
    const res = createDuckstationResources(ID);
    assert.equal(res.gameDbFile(home), null);
    assert.equal(res.gameDbText(home), '');
    const appImageLayout = path.join(files, 'squashfs-root', 'usr', 'bin', 'resources');
    fs.mkdirSync(appImageLayout, { recursive: true });
    fs.writeFileSync(path.join(appImageLayout, 'gamedb.yaml'), 'A');
    assert.equal(res.gameDbText(home), 'A');
    fs.writeFileSync(path.join(appImageLayout, 'gamedb.yaml'), 'A2');
    assert.equal(res.gameDbText(home), 'A', 'the same location: the cached text');
    const olderLayout = path.join(files, 'bin', 'resources');
    fs.mkdirSync(olderLayout, { recursive: true });
    fs.writeFileSync(path.join(olderLayout, 'gamedb.yaml'), 'B');
    assert.equal(res.gameDbText(home), 'B', 'a new location: read again');
    assert.equal(res.gameDbFile(home), path.join(olderLayout, 'gamedb.yaml'));
    assert.deepEqual(res.discSerials('SLUS-00001', home), ['SLUS-00001'], 'no discsets.yaml: the serial alone');
});
