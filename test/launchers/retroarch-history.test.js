'use strict';

// lib/launchers/retroarch-history.js — RetroArch's own "recently played" list (content_history.lpl) → recentGames entries.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tmpDir } = require('../helpers/fs.js');
const {
    parseContentHistory, labelFromPath, createPlaylistLookup, readHistoryEntries,
} = require('../../lib/launchers/retroarch-history.js');
const { systemFromCoreName } = require('../../lib/launchers/retroarch-cores.js');

const SNES = 'Nintendo - Super Nintendo Entertainment System';
// A launch from the command line (= from this launcher), as RetroArch wrote it on the machine (2026-12-05): no label, no db_name.
const CLI_ZIP = {
    path: '/mnt/RETRO/sfc/GAMES/American Gladiators (USA).zip#American Gladiators (USA).sfc',
    label: '',
    core_path: '/home/u/.var/app/org.libretro.RetroArch/config/retroarch/cores/mednafen_supafaust_libretro.so',
    core_name: 'Nintendo - SNES / SFC (Beetle Supafaust)',
    crc32: '',
    db_name: '',
};

function writeJson(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
}

test('parseContentHistory — label/path + the system from db_name (.lpl stripped)', () => {
    const hist = JSON.stringify({ items: [
        { path: '/roms/smb.nes', label: 'Super Mario Bros.', db_name: 'Nintendo - Nintendo Entertainment System.lpl' },
        { path: '/roms/ct.sfc', label: 'Chrono Trigger', db_name: 'Nintendo - Super Nintendo Entertainment System.lpl' },
        { path: '/roms/x', label: 'X' }, // without db_name -> system null
    ] });
    assert.deepEqual(parseContentHistory(hist), [
        { label: 'Super Mario Bros.', path: '/roms/smb.nes', system: 'Nintendo - Nintendo Entertainment System' },
        { label: 'Chrono Trigger', path: '/roms/ct.sfc', system: 'Nintendo - Super Nintendo Entertainment System' },
        { label: 'X', path: '/roms/x', system: null },
    ]);
    assert.deepEqual(parseContentHistory(JSON.stringify({})), []);
});

test('systemFromCoreName — strips the " (<core name variant>)" suffix', () => {
    assert.equal(systemFromCoreName('Sony - PlayStation (Beetle PSX HW)'), 'Sony - PlayStation');
    assert.equal(systemFromCoreName('Nintendo - Nintendo Entertainment System (Mesen)'), 'Nintendo - Nintendo Entertainment System');
    assert.equal(systemFromCoreName('NoParens'), 'NoParens');
    assert.equal(systemFromCoreName(''), null);
    assert.equal(systemFromCoreName(null), null);
});

test('labelFromPath — the file name without extension', () => {
    assert.equal(labelFromPath('/roms/Vigilante 8 - 2nd Offense (USA).cue'), 'Vigilante 8 - 2nd Offense (USA)');
    assert.equal(labelFromPath('/roms/smb.nes'), 'smb');
    assert.equal(labelFromPath(''), null);
    assert.equal(labelFromPath(null), null);
});

test('parseContentHistory — for unrecognized content (empty label/db_name) core_name/path is the fallback (case verified on the machine, 2026-09-12)', () => {
    const hist = JSON.stringify({ items: [
        {
            path: '/mnt/Download/Games/RETRO/Sony - Playstation/Vigilante 8/Vigilante 8 - 2nd Offense (USA).cue',
            label: '', core_name: 'Sony - PlayStation (Beetle PSX HW)', crc32: '', db_name: '',
        },
    ] });
    assert.deepEqual(parseContentHistory(hist), [{
        label: 'Vigilante 8 - 2nd Offense (USA)',
        path: '/mnt/Download/Games/RETRO/Sony - Playstation/Vigilante 8/Vigilante 8 - 2nd Offense (USA).cue',
        system: 'Sony - PlayStation',
    }]);
});

test('readHistoryEntries — the first max items of content_history.lpl in recentGames shape (no time), with cover resolver + the mtime', () => {
    const root = tmpDir('gl-ra-recent-');
    fs.mkdirSync(path.join(root, 'playlists', 'builtin'), { recursive: true });
    fs.writeFileSync(path.join(root, 'playlists', 'builtin', 'content_history.lpl'), JSON.stringify({ items: [
        { path: '/roms/smb.nes', label: 'Super Mario Bros.', db_name: 'Nintendo - Nintendo Entertainment System.lpl' },
        { path: '/roms/ct.sfc', label: 'Chrono Trigger', db_name: 'Nintendo - Super Nintendo Entertainment System.lpl' },
    ] }));
    // cover only for the first
    const bx = path.join(root, 'thumbnails', 'Nintendo - Nintendo Entertainment System', 'Named_Boxarts');
    fs.mkdirSync(bx, { recursive: true });
    fs.writeFileSync(path.join(bx, 'Super Mario Bros..png'), '');

    const { entries: recent, mtimeMs } = readHistoryEntries(root, 3);
    assert.equal(recent.length, 2);
    assert.deepEqual(recent[0], {
        key: 'retroarch:Nintendo - Nintendo Entertainment System:Super Mario Bros.',
        name: 'Super Mario Bros.',
        cover: path.join(bx, 'Super Mario Bros..png'),
        kind: 'retroarch',
        params: { system: 'Nintendo - Nintendo Entertainment System', path: '/roms/smb.nes' },
    });
    assert.equal(mtimeMs, fs.statSync(path.join(root, 'playlists', 'builtin', 'content_history.lpl')).mtimeMs);
    assert.equal(recent[1].cover, null);
    assert.deepEqual(readHistoryEntries(root, 1).entries.map((r) => r.name), ['Super Mario Bros.']);
    assert.deepEqual(readHistoryEntries(path.join(os.tmpdir(), 'gl-ra-nohist'), 3), { entries: [], mtimeMs: 0 });
});

test('parseContentHistory — skips non-object and path-less items, keeps the rest; `max` limits the items', () => {
    const text = JSON.stringify({ items: [null, 5, { label: 'no path' }, { label: 'Tekken 3', path: '/r/t3.cue' }, { path: '/r/b.cue' }] });
    assert.deepEqual(parseContentHistory(text).map((g) => g.path), ['/r/t3.cue', '/r/b.cue']);
    assert.deepEqual(parseContentHistory(text, { max: 1 }).map((g) => g.path), ['/r/t3.cue']);
});

test('labelFromPath — a ROM inside an archive: the member\'s name (also in a subfolder of the archive)', () => {
    assert.equal(labelFromPath(CLI_ZIP.path), 'American Gladiators (USA)');
    assert.equal(labelFromPath('/r/pack.7z#dir/Game.md'), 'Game');
    assert.equal(labelFromPath('/r/Game #1.sfc'), 'Game #1');
});

test('parseContentHistory — an unnamed item: its playlist entry by path, the core\'s systems asked first', () => {
    const asked = [];
    const findEntry = (romPath, prefer) => {
        asked.push({ romPath, prefer });
        return { system: SNES, label: 'American Gladiators (USA)' };
    };
    assert.deepEqual(parseContentHistory({ items: [CLI_ZIP] }, { findEntry }), [{ label: 'American Gladiators (USA)', path: CLI_ZIP.path, system: SNES }]);
    assert.deepEqual(asked, [{ romPath: CLI_ZIP.path, prefer: [SNES, 'Nintendo - SNES / SFC'] }]);
    // a named item (label + db_name) is not looked up
    asked.length = 0;
    parseContentHistory({ items: [{ path: '/r/a.sfc', label: 'A', db_name: `${SNES}.lpl` }] }, { findEntry });
    assert.deepEqual(asked, []);
});

test('parseContentHistory — in no playlist: the member\'s name + the ONE system of the core file (not the core\'s display name)', () => {
    assert.deepEqual(parseContentHistory({ items: [CLI_ZIP] }, { findEntry: () => null }),
        [{ label: 'American Gladiators (USA)', path: CLI_ZIP.path, system: SNES }]);
    // a multi-system core (Genesis Plus GX: 4 systems) → the display name without the variant, as before
    const gg = { path: '/r/x.gg', label: '', core_path: '/c/genesis_plus_gx_libretro.so', core_name: 'Sega - MS/GG/MD/CD (Genesis Plus GX)', db_name: '' };
    assert.equal(parseContentHistory({ items: [gg] })[0].system, 'Sega - MS/GG/MD/CD');
});

test('readHistoryEntries — a command-line launch of a zipped ROM: the playlist\'s system + label, its cover, the Games panel\'s key', () => {
    const root = tmpDir('gl-ra-hist-zip-');
    writeJson(path.join(root, 'playlists', 'builtin', 'content_history.lpl'), { items: [CLI_ZIP] });
    writeJson(path.join(root, 'playlists', 'Sony - PlayStation.lpl'), { items: [{ path: '/r/t3.cue', label: 'Tekken 3 (USA)' }] });
    writeJson(path.join(root, 'playlists', `${SNES}.lpl`), { items: [{ path: CLI_ZIP.path, label: 'American Gladiators (USA)' }] });
    const cover = path.join(root, 'thumbnails', SNES, 'Named_Boxarts', 'American Gladiators (USA).png');
    fs.mkdirSync(path.dirname(cover), { recursive: true });
    fs.writeFileSync(cover, '');
    const [entry] = readHistoryEntries(root, 3).entries;
    assert.equal(entry.key, `retroarch:${SNES}:American Gladiators (USA)`);
    assert.equal(entry.name, 'American Gladiators (USA)');
    assert.equal(entry.cover, cover);
    assert.deepEqual(entry.params, { system: SNES, path: CLI_ZIP.path });
});

test('createPlaylistLookup — remembered until a playlist changes; a path in no playlist → null', () => {
    const root = tmpDir('gl-ra-hist-cache-');
    const lpl = path.join(root, 'playlists', `${SNES}.lpl`);
    writeJson(lpl, { items: [{ path: '/r/a.zip#a.sfc', label: 'Old Name' }] });
    assert.deepEqual(createPlaylistLookup(root)('/r/a.zip#a.sfc', [SNES]), { system: SNES, label: 'Old Name' });
    // a rescan rewrites the playlist (other size + mtime) → read again
    writeJson(lpl, { items: [{ path: '/r/a.zip#a.sfc', label: 'The New Name' }] });
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(lpl, later, later);
    assert.deepEqual(createPlaylistLookup(root)('/r/a.zip#a.sfc', []), { system: SNES, label: 'The New Name' });
    assert.equal(createPlaylistLookup(root)('/r/missing.sfc', [SNES]), null);
    assert.equal(createPlaylistLookup(path.join(os.tmpdir(), 'gl-ra-hist-none'))('/r/a.sfc', []), null);
});

test('createPlaylistLookup — one round lists, stats and parses each playlist once, however many items it resolves', (t) => {
    const root = tmpDir('gl-ra-hist-round-');
    const lpl = path.join(root, 'playlists', `${SNES}.lpl`);
    writeJson(lpl, { items: [1, 2, 3].map((n) => ({ path: `/r/${n}.sfc`, label: `Game ${n}` })) });
    const reads = t.mock.method(fs, 'readFileSync');
    const stats = t.mock.method(fs, 'statSync');
    const find = createPlaylistLookup(root);
    assert.deepEqual([1, 2, 3, 4].map((n) => find(`/r/${n}.sfc`, [SNES])), [
        { system: SNES, label: 'Game 1' }, { system: SNES, label: 'Game 2' }, { system: SNES, label: 'Game 3' }, null,
    ]);
    assert.equal(reads.mock.calls.filter((c) => c.arguments[0] === lpl).length, 1);
    assert.equal(stats.mock.calls.filter((c) => c.arguments[0] === lpl).length, 2, 'the signature + the size check');
});
