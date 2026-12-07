'use strict';

// lib/launchers/shared/cue-sheet.js — the data file of a `.cue` sheet. The fallbacks follow the broken sheets of the user's real
// DuckStation collection (2026-12-05: 7 of 19 pointed nowhere — `Image.bin`, upper-case names, a ripper's Windows path).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../../helpers/fs.js');
const { resolveCueDataFile } = require('../../../lib/launchers/shared/cue-sheet.js');

function folder(files) {
    const dir = tmpDir('gl-cue-');
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
    return dir;
}

test('resolveCueDataFile — the first FILE line relative to the .cue folder, quoted or not', () => {
    const dir = folder({
        'game.bin': 'x',
        'track2.bin': 'x',
        'game.cue': 'FILE "game.bin" BINARY\n  TRACK 01 MODE2/2352\n    INDEX 01 00:00:00\nFILE "track2.bin" BINARY\n',
        'bare.cue': 'FILE game.bin BINARY\n',
    });
    assert.equal(resolveCueDataFile(path.join(dir, 'game.cue')), path.join(dir, 'game.bin'));
    assert.equal(resolveCueDataFile(path.join(dir, 'bare.cue')), path.join(dir, 'game.bin'));
});

test('resolveCueDataFile — the referenced name in another case, or the bare name of a Windows path, in the .cue folder', () => {
    const dir = folder({
        'Metal Gear Solid disc 1.bin': 'x',
        'mgs1.cue': 'FILE "METAL GEAR SOLID DISC 1.BIN" BINARY\n',
        'Tekken 3.bin': 'x',
        'tekken.cue': 'FILE "C:\\Users\\rip\\Desktop\\Tekken 3.bin" BINARY\n',
    });
    assert.equal(resolveCueDataFile(path.join(dir, 'mgs1.cue')), path.join(dir, 'Metal Gear Solid disc 1.bin'));
    assert.equal(resolveCueDataFile(path.join(dir, 'tekken.cue')), path.join(dir, 'Tekken 3.bin'));
});

test('resolveCueDataFile — a renamed bin: the .bin named like the .cue (DuckStation\'s own fallback), in any case', () => {
    const dir = folder({
        '[PS]Silent_Hill.cue': 'FILE "Image.bin" BINARY\n  TRACK 01 MODE2/2352\n',
        '[PS]Silent_Hill.BIN': 'x',
    });
    assert.equal(resolveCueDataFile(path.join(dir, '[PS]Silent_Hill.cue')), path.join(dir, '[PS]Silent_Hill.BIN'));
});

test('resolveCueDataFile — nothing to find -> null: no bin, a folder named like it, no FILE line, no / an oversized .cue', () => {
    const dir = folder({
        'game.cue': 'FILE "Image.bin" BINARY\n',
        'empty.cue': 'REM comment only\n',
        'huge.cue': `FILE "x.bin" BINARY\n${'REM padding\n'.repeat(8000)}`,
        'x.bin': 'x',
    });
    fs.mkdirSync(path.join(dir, 'image.bin'));
    assert.equal(resolveCueDataFile(path.join(dir, 'game.cue')), null);
    assert.equal(resolveCueDataFile(path.join(dir, 'empty.cue')), null);
    assert.equal(resolveCueDataFile(path.join(dir, 'huge.cue')), null);
    assert.equal(resolveCueDataFile(path.join(dir, 'no-such.cue')), null);
});
