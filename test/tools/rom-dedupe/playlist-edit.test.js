'use strict';

// tools/rom-dedupe/playlist-edit.js — taking entries out of a RetroArch playlist and putting them back where they were.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../../helpers/fs.js');
const { removeEntries, restoreEntries, editPlaylists } = require('../../../tools/rom-dedupe/playlist-edit.js');

const PLAYLIST = {
    version: '1.5', default_core_path: '', sort_mode: 0,
    items: ['a', 'b', 'c', 'd'].map((n) => ({ path: `/r/${n}.zip#${n}.gg`, label: n, core_path: 'DETECT', crc32: '00000001|crc' })),
};
const TEXT = `${JSON.stringify(PLAYLIST, null, 2)}\n`;

test('removeEntries + restoreEntries — out by path, back at the old positions, every other field kept', () => {
    const out = removeEntries(TEXT, (p) => p.startsWith('/r/b.zip') || p.startsWith('/r/d.zip'));
    assert.deepEqual(out.removed.map((e) => e.index), [1, 3]);
    assert.deepEqual(JSON.parse(out.text).items.map((it) => it.label), ['a', 'c']);
    const back = restoreEntries(out.text, out.removed);
    assert.equal(back.added, 2);
    assert.deepEqual(JSON.parse(back.text), PLAYLIST);
    assert.deepEqual(restoreEntries(back.text, out.removed), { text: back.text, added: 0 }, 'never doubled');
});

test('removeEntries — nothing to drop → the text is untouched', () => {
    assert.deepEqual(removeEntries(TEXT, () => false), { text: TEXT, removed: [] });
});

test('editPlaylists — a changed playlist is backed up once, then written; an unchanged one is left alone', () => {
    const dir = tmpDir('gl-playlist-edit-');
    const a = path.join(dir, 'A.lpl');
    const b = path.join(dir, 'B.lpl');
    fs.writeFileSync(a, TEXT);
    fs.writeFileSync(b, TEXT);
    const backups = path.join(dir, 'backup');
    const res = editPlaylists([a, b], backups, (text, file) => removeEntries(text, (p) => file === a && p.startsWith('/r/a.zip')));
    assert.equal(res.get(a).removed.length, 1);
    assert.equal(JSON.parse(fs.readFileSync(a, 'utf8')).items.length, 3);
    assert.equal(fs.readFileSync(b, 'utf8'), TEXT);
    assert.deepEqual(fs.readdirSync(backups), ['A.lpl']);
    assert.equal(fs.readFileSync(path.join(backups, 'A.lpl'), 'utf8'), TEXT);
    editPlaylists([a], backups, (text) => removeEntries(text, () => true));
    assert.equal(fs.readFileSync(path.join(backups, 'A.lpl'), 'utf8'), TEXT, 'the first original is kept');
});
