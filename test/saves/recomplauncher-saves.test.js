'use strict';

// lib/saves/recomplauncher-saves.js — the save places of the RecompLauncher games. The fixtures follow its source (src-tauri/src/saves.rs
// `spots`, profile.rs `fill`/`data_dir`, library.rs `Installed`) and the machine (HeyListen `{local}/heylisten/save`, TotK `profile/`).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { tmpDir, withTempHome, writeFile, mkdirp } = require('../helpers/fs.js');
const rs = require('../../lib/saves/recomplauncher-saves.js');
const { detectSaveSources } = require('../../lib/saves/save-sources.js');

const BASES = rs.templateBases({ install: '/g/game', homeDir: '/h', local: '/h/.local/share', config: '/h/.config', documents: '/h/Docs' });

test('resolveTemplate — the Linux meaning of each placeholder (profile::fill); unknown / relative / `..` → null', () => {
    assert.equal(rs.resolveTemplate('{install}/save', BASES), '/g/game/save');
    assert.equal(rs.resolveTemplate('{data}/saves', BASES), '/g/game/recompdata/saves');
    assert.equal(rs.resolveTemplate('{local}/heylisten/save', BASES), '/h/.local/share/heylisten/save');
    assert.equal(rs.resolveTemplate('{appdata}/TwilitRealm/Dusk/USA', BASES), '/h/.local/share/TwilitRealm/Dusk/USA');
    assert.equal(rs.resolveTemplate('{config}/gd-engine/gd01', BASES), '/h/.config/gd-engine/gd01');
    assert.equal(rs.resolveTemplate('{documents}/My Games/X', BASES), '/h/Docs/My Games/X');
    assert.equal(rs.resolveTemplate('{home}/.x', BASES), '/h/.x');
    assert.equal(rs.resolveTemplate('{install}', BASES), '/g/game');
    assert.equal(rs.resolveTemplate('/abs/saves', BASES), '/abs/saves', 'an absolute player pick');
    for (const bad of ['{input:game}/x', '{storage}/x', '{installx}/x', '{local}/{game}', 'relative/saves', '{install}/../../etc', '']) {
        assert.equal(rs.resolveTemplate(bad, BASES), null, bad);
    }
    // a Windows game (through Proton): its AppData / Documents are the prefix's — not known here; its own folder is
    assert.equal(rs.resolveTemplate('{local}/X', BASES, { windowsGame: true }), null);
    assert.equal(rs.resolveTemplate('{documents}/X', BASES, { windowsGame: true }), null);
    assert.equal(rs.resolveTemplate('{install}/save', BASES, { windowsGame: true }), '/g/game/save');
});

test('tooBroad / dropNested — never a whole base folder; only the outermost of nested places', () => {
    for (const p of ['/h', '/h/.local/share', '/h/.local', '/g/game', '/g', '/']) assert.equal(rs.tooBroad(p, BASES), true, p);
    for (const p of ['/h/.local/share/heylisten', '/g/game/profile/save', '/g/game/recompdata']) assert.equal(rs.tooBroad(p, BASES), false, p);
    assert.deepEqual(rs.dropNested(['/a/save', '/a', '/b/x', '/a', '/ab']), ['/a', '/b/x', '/ab']);
});

test('expandPlace — the game folder never, a whole {data} without its caches, a * pattern in the last part', async () => {
    const install = tmpDir('recomp-game-');
    const bases = rs.templateBases({ install, homeDir: '/h', local: '/h/l', config: '/h/c', documents: '/h/d' });
    writeFile(install, 'recompdata/saves/slot1.sav', 'x');
    writeFile(install, 'recompdata/settings.json', '{}');
    writeFile(install, 'recompdata/ShaderCache/big.bin', 'x');
    writeFile(install, 'recompdata/logs/a.log', 'x');
    writeFile(install, 'data/MemoryCardA.raw', 'x');
    writeFile(install, 'data/GZ2E01.gci', 'x');
    writeFile(install, 'data/readme.txt', 'x');
    assert.deepEqual(await rs.expandPlace(install, bases), []);
    assert.deepEqual((await rs.expandPlace(path.join(install, 'recompdata'), bases)).map((p) => path.basename(p)).sort(),
        ['saves', 'settings.json']);
    assert.deepEqual((await rs.expandPlace(path.join(install, 'data', '*.GCI'), bases)).map((p) => path.basename(p)), ['GZ2E01.gci']);
    assert.deepEqual((await rs.expandPlace(path.join(install, 'data', 'MemoryCard*.raw'), bases)).map((p) => path.basename(p)),
        ['MemoryCardA.raw']);
    assert.deepEqual(await rs.expandPlace(path.join(install, '*', 'x.sav'), bases), [], 'a * above the last part is not followed');
    assert.deepEqual(await rs.expandPlace(path.join(install, 'nope', '*.sav'), bases), [], 'a missing folder');
    assert.deepEqual(await rs.expandPlace('/g/x.sav', bases), ['/g/x.sav'], 'a plain path as it is (a missing one is dropped later)');
});

test('recomplauncherSavePaths + detectSaveSources — own file, catalog copy, the player\'s picks, our known places, both variants', async () => {
    await withTempHome(async (home) => {
        const lib = path.join(home, 'Games', 'Recomp Library');
        const g = (id) => path.join(lib, id);
        const nativeRoot = '.local/share/com.recomplauncher.app';
        writeFile(home, `${nativeRoot}/library.json`, JSON.stringify({
            installed: {
                // HeyListen: its own file; the player's own build → `{install}/HeyListen/...` is not there, `{local}` is
                heylisten: { id: 'heylisten', path: g('heylisten'), exe: '/home/x/Games/HeyListen/bin/hookshot', save_place: null },
                // TotK: names nothing → our known places
                'totk-pc-recomp': { id: 'totk-pc-recomp', path: g('totk-pc-recomp'), exe: 'totk' },
                // no file in its folder → the catalog's copy; plus the player's own extra folder
                athelas: { id: 'athelas', path: g('athelas'), more_save_places: ['{home}/athelas-extra'] },
                // a Windows build through Proton: its `{local}` is the prefix's (skipped), its own folder is not
                winrecomp: { id: 'winrecomp', path: g('winrecomp'), exe: 'Game.exe', proton: true },
                // the player picked the whole home folder: never
                greedy: { id: 'greedy', path: g('greedy'), save_place: '{home}' },
                rootgame: { id: 'rootgame', path: '/' },
            },
        }));
        writeFile(home, `${nativeRoot}/cache/pc-catalog.json`, JSON.stringify({
            apps: [{ id: 'athelas', launcher: { saves: ['{install}/user/save'], games: [{ saves: ['{config}/athelas/G1'] }] } }],
        }));
        writeFile(g('heylisten'), 'recomplauncher.json', JSON.stringify({
            format: 1, saves: ['{install}/HeyListen/user/save', '{local}/heylisten/save', '{install}/HeyListen/hookshot_options.ini'],
        }));
        writeFile(home, '.local/share/heylisten/save/5a3c/slot_00/progress.sav', 'hl');
        writeFile(g('totk-pc-recomp'), 'profile/save/c3b2/slot_00/progress.sav', 'totk');
        writeFile(g('totk-pc-recomp'), 'profile/account.uid', Buffer.alloc(16));
        writeFile(g('totk-pc-recomp'), 'profile/save-backup/20261203/slot_00/progress.sav', 'old');
        writeFile(g('totk-pc-recomp'), 'seed-programs.bin', Buffer.alloc(64));
        writeFile(g('athelas'), 'user/save/a.sav', 'a');
        writeFile(home, '.config/athelas/G1/g1.sav', 'g1');
        writeFile(home, 'athelas-extra/x.sav', 'x');
        writeFile(g('winrecomp'), 'recomplauncher.json', JSON.stringify({ saves: ['{local}/WinGame/saves', '{install}/save'] }));
        writeFile(home, '.local/share/WinGame/saves/linux-side.sav', 'no');
        writeFile(g('winrecomp'), 'save/w.sav', 'w');
        // the flatpak variant: its `{local}` is the sandbox's data home
        const flatRoot = '.var/app/com.recomplauncher.RecompLauncher/data/com.recomplauncher.app';
        writeFile(home, `${flatRoot}/library.json`, JSON.stringify({ installed: { fl: { id: 'fl', path: g('fl') } } }));
        writeFile(g('fl'), 'recomplauncher.json', JSON.stringify({ saves: ['{local}/FlGame/saves'] }));
        writeFile(home, '.var/app/com.recomplauncher.RecompLauncher/data/FlGame/saves/f.sav', 'f');
        mkdirp(g('greedy'));

        const found = await detectSaveSources({ homeDir: home });
        const recomp = found.find((s) => s.id === 'recomplauncher');
        assert.ok(recomp, 'the RecompLauncher source');
        assert.deepEqual(recomp.paths.map((p) => path.relative(home, p.path)).sort(), [
            '.config/athelas/G1',
            '.local/share/heylisten/save',
            '.var/app/com.recomplauncher.RecompLauncher/data/FlGame/saves',
            'Games/Recomp Library/athelas/user/save',
            'Games/Recomp Library/totk-pc-recomp/profile/account.uid',
            'Games/Recomp Library/totk-pc-recomp/profile/save',
            'Games/Recomp Library/winrecomp/save',
            'athelas-extra',
        ].sort());
        assert.equal(recomp.name, 'RecompLauncher');
    });
});

test('recomplauncherSavePaths — no RecompLauncher / broken library.json: empty, never throws', async () => {
    await withTempHome(async (home) => {
        assert.deepEqual(await rs.recomplauncherSavePaths({ homeDir: home }), []);
        writeFile(home, '.local/share/com.recomplauncher.app/library.json', '{ broken');
        assert.deepEqual(await rs.recomplauncherSavePaths({ homeDir: home }), []);
    });
});
