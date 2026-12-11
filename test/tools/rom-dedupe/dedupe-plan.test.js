'use strict';

// tools/rom-dedupe/dedupe-plan.js — which playlist ROM files are surplus copies, and which copy stays.

const test = require('node:test');
const assert = require('node:assert/strict');
const { collectRomFiles, planDedupe } = require('../../../tools/rom-dedupe/dedupe-plan.js');
const { signatureOf } = require('../../../tools/rom-dedupe/rom-identity.js');

const pl = (system, items) => ({ file: `/ra/playlists/${system}.lpl`, system, items });
const item = (p, crc, label = 'Game (USA)') => ({ path: p, label, crc32: `${crc}|crc` });

/** An identity whose members are `{ name: crc }` (size 10 each). */
function okId(members) {
    const map = new Map(Object.entries(members).map(([name, crc]) => [name, { crc, size: 10 }]));
    return { ok: true, signature: signatureOf(map), size: 10 * map.size, members: map };
}

/** Plans a set of playlists where every candidate's identity matches its playlist entries (`ids` overrides). */
function plan(playlists, { ids = {}, ...opts } = {}) {
    const { files, candidates } = collectRomFiles(playlists);
    const identities = new Map(candidates.map((f) => {
        const rec = files.get(f);
        return [f, ids[f] || okId(Object.fromEntries(rec.refs.map((r) => [r.member, r.crc])))];
    }));
    return planDedupe({ files, identities, ...opts });
}

test('collectRomFiles — serial / no CRC / disc image / BIOS folder / relative path are skipped; only shared CRCs are candidates', () => {
    const { files, candidates, skipped } = collectRomFiles([
        pl('Sony - PlayStation', [
            { path: '/r/psx/a.cue', crc32: '11111111|crc' },
            { path: '/r/psx/b.iso', crc32: 'SLUS-00001|serial' },
        ]),
        pl('Sega - Mega Drive - Genesis', [
            item('/r/md/x.bin', 'AAAA0001'), item('/r/md2/x.bin', 'aaaa0001'), item('/r/BIOS/sk.bin', 'AAAA0001'),
            item('/r/system/s.bin', 'AAAA0001'), item('rel/y.bin', 'AAAA0002'), { path: '/r/md/z.bin', crc32: '' },
            item('/r/cd/t.bin', 'BBBB0001'), item('/r/md/u.bin', 'CCCC0001'), item('/r/md/zero.bin', '00000000'),
        ]),
    ], { sheetDirs: new Set(['/r/cd']), firmwareDirs: ['/r/system'] });
    assert.deepEqual(skipped, { serial: 1, noCrc: 2, disc: 2, notAbsolute: 1, bios: 2 });
    assert.deepEqual(candidates, ['/r/md/x.bin', '/r/md2/x.bin']);
    assert.equal(files.get('/r/md2/x.bin').refs[0].crc, 'AAAA0001', 'the CRC is upper-cased');
    assert.ok(files.has('/r/md/u.bin'), 'a unique ROM is still a file of its folder');
});

test('collectRomFiles — the entries of one archive are one file; a Mega Drive .bin without a sheet beside it is a ROM', () => {
    const { files, skipped } = collectRomFiles([pl('Sega - Mega Drive - Genesis', [
        item('/r/z/pack.zip#a.md', 'AAAA0001'), item('/r/z/pack.zip#b.md', 'AAAA0002'), item('/r/md/c.bin', 'AAAA0003'),
    ])]);
    assert.equal(skipped.disc, 0);
    assert.deepEqual(files.get('/r/z/pack.zip').refs.map((r) => r.member), ['a.md', 'b.md']);
});

test('planDedupe — mirrored folders: the shorter path stays, the other folder goes as a whole', () => {
    const p = plan([pl('Sega - Game Gear', [
        item('/r/gg/a.zip#a.gg', 'A0000001', 'A (USA)'), item('/r/fds/gg/a.zip#a.gg', 'A0000001', 'A (USA)'),
        item('/r/gg/b.zip#b.gg', 'B0000001', 'B (USA)'), item('/r/fds/gg/b.zip#b.gg', 'B0000001', 'B (USA)'),
    ])]);
    assert.deepEqual(p.moves.map((m) => [m.file, m.keeper, m.reason]), [
        ['/r/fds/gg/a.zip', '/r/gg/a.zip', 'shorter path'],
        ['/r/fds/gg/b.zip', '/r/gg/b.zip', 'shorter path'],
    ]);
    assert.deepEqual(p.folders, [{ dir: '/r/fds/gg', moving: 2, bytes: 20, files: 2, all: true }]);
});

test('planDedupe — two paths of ONE file (a symlinked / bind-mounted folder) are no copies: nothing moves', () => {
    const same = { ...okId({ '': 'A0000001' }), inode: '2049:77' };
    const p = plan([pl('Nintendo - Super Nintendo Entertainment System', [
        item('/r/real/snes/game.sfc', 'A0000001'), item('/r/alias/snes/game.sfc', 'A0000001'),
    ])], { ids: { '/r/real/snes/game.sfc': same, '/r/alias/snes/game.sfc': same } });
    assert.deepEqual(p.moves, []);
});

test('planDedupe — a path of a file reached twice never moves, even when a third, real copy stays', () => {
    const same = { ...okId({ '': 'A0000001' }), inode: '2049:77' };
    const files = ['/r/alias/snes/game.sfc', '/r/copy/snes/game.sfc', '/r/real/snes/game.sfc'];
    const p = plan([pl('Nintendo - Super Nintendo Entertainment System', files.map((f) => item(f, 'A0000001')))], {
        ids: { '/r/real/snes/game.sfc': same, '/r/alias/snes/game.sfc': same }, prefer: ['/r/copy'],
    });
    assert.deepEqual(p.moves, []);
});

test('collectRomFiles — a disk image an .m3u lists is a disc file, never a candidate', () => {
    const items = [item('/r/a/Game (Disk 1).adf', 'A0000001'), item('/r/full/Game (Disk 1).adf', 'A0000001')];
    const { candidates, skipped } = collectRomFiles([pl('Commodore - Amiga', items)], { m3uFiles: new Set(['/r/a/Game (Disk 1).adf']) });
    assert.deepEqual(candidates, []);
    assert.equal(skipped.disc, 1);
});

test('planDedupe — the folder with more ROMs of its own stays, even on a longer path', () => {
    const p = plan([pl('Nintendo - Nintendo Entertainment System', [
        item('/r/x/a.nes', 'A0000001'), item('/r/full/set/a.nes', 'A0000001'), item('/r/full/set/only-here.nes', 'C0000001'),
    ])]);
    assert.deepEqual(p.moves.map((m) => [m.file, m.reason]), [['/r/x/a.nes', 'its folder has more ROMs of its own']]);
    assert.equal(p.folders[0].all, true);
});

test('planDedupe — the copy that stays: save > launcher setting > history > outside --only > --prefer > named like the game', () => {
    const one = (opts, playlists = [pl('S', [item('/r/a/rom.zip#x.sfc', 'A0000001', 'Rom'), item('/r/bb/x.sfc', 'A0000001', 'Rom')])]) => {
        const p = plan(playlists, opts);
        return [p.groups[0].keeper, p.groups[0].reason];
    };
    const A = '/r/a/rom.zip';
    const B = '/r/bb/x.sfc';
    assert.deepEqual(one({ saveFiles: new Set([B]), settingFiles: new Set([A]) }), [B, 'has a save file']);
    assert.deepEqual(one({ settingFiles: new Set([B]), historyFiles: new Set([A]) }), [B, 'has a launcher setting']);
    assert.deepEqual(one({ historyFiles: new Set([B]), prefer: ['/r/a'] }), [B, 'in RetroArch history / favorites']);
    assert.deepEqual(one({ only: ['/r/bb'], prefer: ['/r/bb'] }), [A, 'outside --only']);
    assert.deepEqual(one({ prefer: ['/r/zz', '/r/bb'] }), [B, 'preferred folder']);
    // neither is named "rom" — A's archive is: the file named like the game stays although its path is longer
    assert.deepEqual(one({}), [A, 'named like the game']);
});

test('planDedupe — --only moves just the copies under it; --system limits the playlists', () => {
    const lists = [
        pl('Sega - Mega Drive - Genesis', [item('/r/keep/a.md', 'A0000001'), item('/r/junk/a.md', 'A0000001'), item('/r/other/a.md', 'A0000001')]),
        pl('Nintendo - Nintendo Entertainment System', [item('/r/n1/b.nes', 'B0000001'), item('/r/n2/b.nes', 'B0000001')]),
    ];
    const onlyJunk = plan(lists, { only: ['/r/junk'] });
    assert.deepEqual(onlyJunk.moves.map((m) => m.file), ['/r/junk/a.md']);
    assert.notEqual(onlyJunk.moves[0].keeper, '/r/junk/a.md');
    const mega = plan(lists, { systems: ['mega drive'] });
    assert.deepEqual(mega.moves.map((m) => m.systems[0]), ['Sega - Mega Drive - Genesis', 'Sega - Mega Drive - Genesis']);
});

test('planDedupe — a zipped and a bare copy of the same ROM are one group', () => {
    const p = plan([pl('S', [item('/r/zip/a.zip#a.nes', 'A0000001'), item('/r/raw/a.nes', 'A0000001')])]);
    assert.equal(p.moves.length, 1);
});

test('planDedupe — only verified copies: an extra member, a stale entry or an unreadable file is never moved', () => {
    const lists = [pl('MAME 2003-Plus', [
        item('/r/m1/game.zip#rom1', 'A0000001'), item('/r/m2/game.zip#rom1', 'A0000001'),
        item('/r/m3/game.zip#rom1', 'A0000001'), item('/r/m4/game.zip#rom1', 'A0000001'),
    ])];
    const p = plan(lists, {
        ids: {
            '/r/m2/game.zip': okId({ rom1: 'A0000001', rom2: 'F0000001' }), // another set sharing its first chip
            '/r/m3/game.zip': okId({ rom1: 'C0000001' }), // replaced since the scan
            '/r/m4/game.zip': { ok: false, why: 'missing' },
        },
    });
    assert.equal(p.moves.length, 0);
    assert.deepEqual(p.problems.stale, ['/r/m3/game.zip']);
    assert.deepEqual(p.problems.missing, ['/r/m4/game.zip']);
});

test('planDedupe — the same content listed by two systems only matches a copy listed by the same two', () => {
    const p = plan([
        pl('Sega - Game Gear', [item('/r/a/x.gg', 'A0000001'), item('/r/b/x.gg', 'A0000001')]),
        pl('Sega - Master System - Mark III', [item('/r/a/x.gg', 'A0000001')]),
    ]);
    assert.equal(p.moves.length, 0);
});
