'use strict';

// lib/games/metadata/local-screenshots.js — the screenshots a launcher / emulator saved itself, listed from its folders.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const { listScreenshots, SCREENSHOT_THUMBS } = require('../../../lib/games/metadata/local-screenshots.js');

/** A file with a given age (minutes) — the list is ordered by mtime. */
function shot(dir, rel, minutesAgo) {
    writeFile(dir, rel, 'img');
    const t = (Date.now() - minutesAgo * 60000) / 1000;
    fs.utimesSync(path.join(dir, rel), t, t);
    return path.join(dir, rel);
}

test('listScreenshots — the images only, newest first; thumbs = the newest 3, full = all; none → null', async () => {
    const dir = tmpDir('gl-shots-');
    for (const m of [5, 1, 3, 2, 4]) shot(dir, `s${m}.png`, m); // `s<n>` = n minutes old
    writeFile(dir, 'notes.txt', 'x');
    writeFile(dir, '._s9.png', 'macOS junk');
    const byAge = [1, 2, 3, 4, 5].map((m) => path.join(dir, `s${m}.png`));
    assert.deepEqual(await listScreenshots([{ dir }]), { count: 5, thumbs: byAge.slice(0, SCREENSHOT_THUMBS), full: byAge });
    assert.equal(await listScreenshots([{ dir: path.join(dir, 'missing') }]), null);
    assert.equal(await listScreenshots([{ dir, match: () => false }]), null);
    assert.equal(await listScreenshots(null), null);
    assert.equal(await listScreenshots([{ dir: '' }, null]), null);
});

test('listScreenshots — `match` keeps a game\'s own files of a shared folder; `subdirs` = one level deeper; a file listed twice counts once', async () => {
    const dir = tmpDir('gl-shots-match-');
    const mine = shot(dir, 'Mine_1.png', 2);
    shot(dir, 'Other_1.png', 1);
    const sub = shot(dir, 'Game Folder/Mine_2.jpg', 1);
    shot(dir, 'Game Folder/deeper/Mine_3.png', 0);
    const match = (n) => n.startsWith('Mine_');
    assert.deepEqual((await listScreenshots([{ dir, match }])).full, [mine]);
    assert.deepEqual((await listScreenshots([{ dir, match, subdirs: true }])).full, [sub, mine]);
    assert.equal((await listScreenshots([{ dir, match }, { dir, match }])).count, 1);
});

test('listScreenshots — a symlinked file is followed, a broken one skipped', async () => {
    const dir = tmpDir('gl-shots-link-');
    const target = shot(tmpDir('gl-shots-target-'), 'real.png', 1);
    fs.symlinkSync(target, path.join(dir, 'link.png'));
    fs.symlinkSync(path.join(dir, 'gone.png'), path.join(dir, 'broken.png'));
    assert.deepEqual((await listScreenshots([{ dir }])).full, [path.join(dir, 'link.png')]);
});
