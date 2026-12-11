'use strict';

// lib/games/game-details.js — the data of the Games panel's details view.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { withTempHome, writeFile, tmpDir } = require('../helpers/fs.js');
const { createGameDetails, fileInfo, launcherPlay } = require('../../lib/games/game-details.js');

test('fileInfo — file with size, folder without size, missing / no path (asked out of process)', async () => {
    const dir = tmpDir();
    const f = writeFile(dir, 'game.iso', Buffer.alloc(1234));
    assert.deepEqual(await fileInfo(f), { path: f, exists: true, isDir: false, sizeBytes: 1234 });
    assert.deepEqual(await fileInfo(dir), { path: dir, exists: true, isDir: true, sizeBytes: null });
    assert.deepEqual(await fileInfo(path.join(dir, 'missing.iso')), {
        path: path.join(dir, 'missing.iso'), exists: false, isDir: false, sizeBytes: null, unreachable: false,
    });
    assert.equal(await fileInfo(undefined), null);
    assert.equal(await fileInfo(''), null);
});

test('fileInfo — a ROM inside an archive (RetroArch `<zip>#<member>`): the archive\'s state and size; the shown path stays whole', async () => {
    const dir = tmpDir();
    const zip = writeFile(dir, 'American Gladiators (USA).zip', Buffer.alloc(321));
    const rom = `${zip}#American Gladiators (USA).sfc`;
    assert.deepEqual(await fileInfo(rom), { path: rom, exists: true, isDir: false, sizeBytes: 321 });
    assert.equal((await fileInfo(path.join(dir, 'missing.zip#a.sfc'))).exists, false);
});

test('fileInfo — no answer in time (a sleeping NAS): unreachable, not missing; the archive is not asked again', async () => {
    const asked = [];
    const info = async (p) => { asked.push(p); return { status: 'unreachable', isDir: false, sizeBytes: null }; };
    const res = await fileInfo('/mnt/nas/snes/a.zip#a.sfc', info);
    assert.deepEqual(res, { path: '/mnt/nas/snes/a.zip#a.sfc', exists: false, isDir: false, sizeBytes: null, unreachable: true });
    assert.deepEqual(asked, ['/mnt/nas/snes/a.zip#a.sfc']);
});

test('launcherPlay — the usage entry by key; RetroArch (not ROM-level) → null', () => {
    const usage = {
        'pcsx2-game-SCUS-97472': { count: 3, totalMs: 5400000, lastLaunchedAt: '2026-09-20T10:00:00.000Z' },
        'retroarch-game': { count: 9, totalMs: 1 },
    };
    assert.deepEqual(launcherPlay(usage, 'pcsx2-game-SCUS-97472'), {
        count: 3, totalMs: 5400000, lastLaunchedAt: '2026-09-20T10:00:00.000Z',
    });
    assert.equal(launcherPlay(usage, 'retroarch:NES:Metroid'), null);
    assert.equal(launcherPlay(usage, 'steam-game-1'), null);
    assert.equal(launcherPlay(usage, undefined), null);
});

test('getGameDetails — launcher + native playtime + file + cover override', async () => {
    await withTempHome(async (home) => {
        const rom = writeFile(home, 'roms/sotc.iso', Buffer.alloc(10));
        const override = writeFile(home, 'Pictures/launchers-launcher/covers/pcsx2/SCUS-97472.png', 'x');
        const calls = [];
        const details = createGameDetails({
            config: { get: (k, d) => (k === 'usage' ? { 'pcsx2-game-SCUS-97472': { count: 1, totalMs: 60000 } } : d) },
            nativePlay: {
                pcsx2: (p) => { calls.push(p); return { playtimeMs: 7200000, lastPlayedAt: 1758000000000, label: 'PCSX2' }; },
            },
        });
        const res = await details.getGameDetails({
            key: 'pcsx2-game-SCUS-97472', kind: 'pcsx2', params: { path: rom, serial: 'SCUS-97472' },
        });
        assert.deepEqual(calls, [{ path: rom, serial: 'SCUS-97472' }]);
        assert.equal(res.launcher.count, 1);
        assert.equal(res.native.label, 'PCSX2');
        assert.equal(res.file.sizeBytes, 10);
        assert.equal(res.cover.override, override);
        assert.equal(res.cover.suggestion, override);
    });
});

test('getGameDetails — a manual background (heroes/) replaces the metadata\'s hero, the logo stays; none → the metadata untouched', async () => {
    await withTempHome(async (home) => {
        const meta = { hero: '/steam/library_hero.jpg', logo: '/steam/logo.png', developer: 'Valve' };
        const details = createGameDetails({ config: { get: (k, d) => d }, metadata: async () => meta });
        const plain = await details.getGameDetails({ key: 'steam-game-620', kind: 'steam', params: { appid: '620' } });
        assert.equal(plain.metadata, meta);
        assert.deepEqual(plain.hero, { override: null });
        const hero = writeFile(home, 'Pictures/launchers-launcher/heroes/steam/620.png', 'x');
        const res = await details.getGameDetails({ key: 'steam-game-620', kind: 'steam', params: { appid: '620' } });
        assert.deepEqual(res.metadata, { hero, logo: '/steam/logo.png', developer: 'Valve' });
        assert.deepEqual(res.hero, { override: hero });
        assert.equal(meta.hero, '/steam/library_hero.jpg'); // the provider's (cached) object is not mutated
        assert.equal(res.cover.override, null); // a background is not a cover
        // no metadata at all → just the hero
        const bare = createGameDetails({ config: { get: (k, d) => d } });
        assert.deepEqual((await bare.getGameDetails({ key: 'steam-game-620', kind: 'steam', params: {} })).metadata, { hero });
    });
});

test('getGameDetails — unknown kind / throwing source / missing fields: does not throw, empty fields', async () => {
    await withTempHome(async (home) => {
        const logs = [];
        const details = createGameDetails({
            config: { get: () => { throw new Error('config error'); } },
            nativePlay: { steam: async () => { throw new Error('steam error'); } },
            log: (m) => logs.push(m),
        });
        const res = await details.getGameDetails({ key: 'steam-game-620', kind: 'steam', params: { appid: '620' } });
        assert.equal(res.native, null);
        assert.equal(res.launcher, null);
        assert.equal(res.file, null);
        assert.equal(res.cover.override, null);
        assert.equal(res.cover.suggestion, path.join(home, 'Pictures/launchers-launcher/covers/steam/620.png'));
        assert.equal(logs.length, 2);
        const empty = await details.getGameDetails(null);
        assert.deepEqual(empty.cover, { override: null, suggestion: null });
        assert.deepEqual(empty.hero, { override: null });
        // The prototype chain is not a kind: `constructor` / `toString` are not called as a source.
        assert.equal((await details.getGameDetails({ kind: 'toString', key: 'x-game-1' })).native, null);
    });
});

test('getGameDetails — the result of the metadata dep in the `metadata` field; null on error, the other fields stay', async () => {
    const { createGameDetails } = require('../../lib/games/game-details.js');
    const ok = createGameDetails({ config: { get: (k, d) => d }, metadata: async (kind, params) => ({ developer: `${kind}:${params.appName}` }) });
    assert.deepEqual((await ok.getGameDetails({ key: 'heroic-game-a1', kind: 'heroic', params: { appName: 'a1' } })).metadata, { developer: 'heroic:a1' });
    const bad = createGameDetails({ config: { get: (k, d) => d }, metadata: async () => { throw new Error('boom'); } });
    const res = await bad.getGameDetails({ key: 'heroic-game-a1', kind: 'heroic', params: {} });
    assert.equal(res.metadata, null);
    assert.ok('cover' in res && 'launcher' in res);
});

test('getGameDetails — `art`: a manual cover wins over the shown one, an existing shown cover is classified, a missing one gets a reason',
    async () => {
        await withTempHome(async (home) => {
            const coversRoot = path.join(home, '.local/share/launchers-launcher/covers');
            const shown = writeFile(coversRoot, 'ryujinx/0100F2C0115B6000.jpg', 'x');
            const details = createGameDetails({ config: { get: (k, d) => d }, coversRoot, coverDownloadOn: () => false });
            const entry = { key: 'ryujinx-game-0100F2C0115B6000', kind: 'ryujinx', params: { titleId: '0100F2C0115B6000' } };
            const res = await details.getGameDetails({ ...entry, cover: shown });
            assert.deepEqual(res.art, {
                source: 'Ryujinx', cover: { origin: 'downloaded', service: 'api.nlib.cc', path: shown }, hero: { origin: 'none' },
            });
            // a shown path that is gone / relative / not a string → treated as no cover
            for (const cover of [path.join(coversRoot, 'ryujinx/gone.jpg'), 'ryujinx/x.jpg', 42]) {
                assert.deepEqual((await details.getGameDetails({ ...entry, cover })).art.cover,
                    { origin: 'none', reason: 'downloadOff', service: 'api.nlib.cc' });
            }
            const manual = writeFile(home, 'Pictures/launchers-launcher/covers/ryujinx/0100F2C0115B6000.png', 'x');
            assert.deepEqual((await details.getGameDetails({ ...entry, cover: shown })).art.cover, { origin: 'manual', path: manual });
        });
    });
