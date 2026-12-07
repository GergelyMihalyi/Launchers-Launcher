'use strict';

// lib/launchers/shared/libretro-archive-path.js — RetroArch's `<archive>.zip#<member>` path → the file on disk + the member.

const test = require('node:test');
const assert = require('node:assert/strict');
const { splitArchivePath } = require('../../../lib/launchers/shared/libretro-archive-path.js');

test('splitArchivePath — a ROM inside a .zip / .7z / .apk: the archive + the member (also with a subfolder in the archive)', () => {
    assert.deepEqual(splitArchivePath('/r/sfc/American Gladiators (USA).zip#American Gladiators (USA).sfc'),
        { file: '/r/sfc/American Gladiators (USA).zip', member: 'American Gladiators (USA).sfc' });
    assert.deepEqual(splitArchivePath('/r/a.7z#b.md'), { file: '/r/a.7z', member: 'b.md' });
    assert.deepEqual(splitArchivePath('/r/a.ZIP#dir/b.sfc'), { file: '/r/a.ZIP', member: 'dir/b.sfc' });
    assert.deepEqual(splitArchivePath('/r/x.apk#c.bin'), { file: '/r/x.apk', member: 'c.bin' });
});

test('splitArchivePath — a `#` not right after an archive extension is part of the name (libretro path_get_archive_delim)', () => {
    assert.deepEqual(splitArchivePath('/r/Game #1.sfc'), { file: '/r/Game #1.sfc', member: '' });
    assert.deepEqual(splitArchivePath('/r/#1/a.zip#b #2.sfc'), { file: '/r/#1/a.zip', member: 'b #2.sfc' });
    assert.deepEqual(splitArchivePath('/r/a.zipx#b.sfc'), { file: '/r/a.zipx#b.sfc', member: '' });
});

test('splitArchivePath — a plain path stays; no / non-string path → empty', () => {
    assert.deepEqual(splitArchivePath('/r/a.sfc'), { file: '/r/a.sfc', member: '' });
    assert.deepEqual(splitArchivePath('/r/a.zip'), { file: '/r/a.zip', member: '' });
    assert.deepEqual(splitArchivePath(''), { file: '', member: '' });
    assert.deepEqual(splitArchivePath(undefined), { file: '', member: '' });
    assert.deepEqual(splitArchivePath(42), { file: '', member: '' });
});
