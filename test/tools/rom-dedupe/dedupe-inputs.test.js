'use strict';

// tools/rom-dedupe/dedupe-inputs.js — RetroArch's folders, saves, history and the launcher's per-ROM settings as dedupe inputs.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../../helpers/fs.js');
const {
    retroarchFolders, filesWithSaves, historyFiles, launcherChoices, sheetDirsOf, m3uListedFiles, saveStem,
} = require('../../../tools/rom-dedupe/dedupe-inputs.js');

const write = (p, text = '') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const rec = (file, ...paths) => [file, { file, dir: path.dirname(file), refs: paths.map((p) => ({ path: p })), systems: ['S'] }];

test('saveStem — saves and states, numbered and auto states; anything else → null', () => {
    assert.equal(saveStem('Zoop (USA).srm'), 'zoop (usa)');
    assert.equal(saveStem('Zoop (USA).state3'), 'zoop (usa)');
    assert.equal(saveStem('Zoop (USA).state.auto'), 'zoop (usa)');
    assert.equal(saveStem('Zoop (USA).zip'), null);
    assert.equal(saveStem('gamelist.xml'), null);
});

test('retroarchFolders — from retroarch.cfg (~ expanded), defaults when unset', () => {
    const ra = tmpDir('gl-dedupe-inputs-');
    write(path.join(ra, 'retroarch.cfg'), 'savefile_directory = "~/my-saves"\nsystem_directory = "default"\n');
    const f = retroarchFolders(ra, '/home/u');
    assert.deepEqual(f, { saveDirs: ['/home/u/my-saves', path.join(ra, 'states')], systemDir: path.join(ra, 'system') });
});

test('filesWithSaves — a save in RetroArch\'s (per-core) save folder or right next to the ROM, by archive or member name', () => {
    const dir = tmpDir('gl-dedupe-inputs-');
    const saves = path.join(dir, 'saves');
    write(path.join(saves, 'Genesis Plus GX', 'Member Name.srm'));
    write(path.join(dir, 'roms', 'b', 'Beside.srm'));
    const files = new Map([
        rec(path.join(dir, 'roms', 'a', 'pack.zip'), `${path.join(dir, 'roms', 'a', 'pack.zip')}#Member Name.gg`),
        rec(path.join(dir, 'roms', 'b', 'Beside.zip'), path.join(dir, 'roms', 'b', 'Beside.zip')),
        rec(path.join(dir, 'roms', 'c', 'Beside.zip'), path.join(dir, 'roms', 'c', 'Beside.zip')),
    ]);
    const out = filesWithSaves([...files.keys()], files, [saves, path.join(dir, 'no-states')]);
    assert.deepEqual([...out].map((f) => path.relative(dir, f)), ['roms/a/pack.zip', 'roms/b/Beside.zip']);
});

test('historyFiles — the archive files of RetroArch\'s history and favorites (both locations)', () => {
    const ra = tmpDir('gl-dedupe-inputs-');
    write(path.join(ra, 'playlists', 'builtin', 'content_history.lpl'), JSON.stringify({ items: [{ path: '/r/a.zip#a.sfc' }] }));
    write(path.join(ra, 'content_favorites.lpl'), JSON.stringify({ items: [{ path: '/r/b.nes' }, { nope: 1 }] }));
    assert.deepEqual([...historyFiles(ra)].sort(), ['/r/a.zip', '/r/b.nes']);
});

test('launcherChoices — the files of `retroarch-rom:` settings + the game folder; no config → nothing', () => {
    const dir = tmpDir('gl-dedupe-inputs-');
    const cfg = path.join(dir, 'config.json');
    write(cfg, JSON.stringify({
        gameLaunchOptions: { 'retroarch-rom:/r/a.zip#a.sfc': { args: '' }, 'steam-game-1': {} },
        mangohudGames: { 'retroarch-rom:/r/b.nes': true },
        romRoot: '/mnt/games',
    }));
    const c = launcherChoices(cfg);
    assert.deepEqual([...c.settingFiles].sort(), ['/r/a.zip', '/r/b.nes']);
    assert.equal(c.romRoot, '/mnt/games');
    assert.deepEqual(launcherChoices(path.join(dir, 'missing.json')), { settingFiles: new Set(), romRoot: '' });
});

test('sheetDirsOf — only the folders of track-type entries that also hold a sheet', () => {
    const dir = tmpDir('gl-dedupe-inputs-');
    write(path.join(dir, 'psx', 'g.cue'));
    write(path.join(dir, 'md', 'x.bin'));
    const out = sheetDirsOf([{ items: [{ path: path.join(dir, 'psx', 'g (Track 1).bin') }, { path: path.join(dir, 'md', 'x.bin') }] }]);
    assert.deepEqual([...out], [path.join(dir, 'psx')]);
});

test('m3uListedFiles — the disk images the .m3u files of the ROM folders list (relative, `file|label`, comments skipped)', () => {
    const dir = tmpDir('gl-dedupe-m3u-');
    const amiga = path.join(dir, 'amiga');
    write(path.join(amiga, 'Game.m3u'), '#EXTM3U\nGame (Disk 1 of 2).adf\r\n\ndisks/Game (Disk 2 of 2).adf|Disk B\n');
    write(path.join(amiga, 'Game (Disk 1 of 2).adf'));
    const out = m3uListedFiles([{ items: [{ path: path.join(amiga, 'Game (Disk 1 of 2).adf') }, { path: path.join(dir, 'gone', 'x.adf') }] }]);
    assert.deepEqual([...out].sort(), [path.join(amiga, 'Game (Disk 1 of 2).adf'), path.join(amiga, 'disks', 'Game (Disk 2 of 2).adf')]);
});
