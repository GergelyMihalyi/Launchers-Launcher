'use strict';

// lib/ipc/game-details-ipc.js — the details view (native playtime, metadata), the Games panel filter data, the screenshot → cover /
// background step, and the background metadata refresh's push (lib/games/game-info-service.js behind them).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { withTempHome, writeFile, tmpDir } = require('../helpers/fs.js');
const { fakeIpcMain } = require('../helpers/ipc.js');
const { registerGameDetailsIpc } = require('../../lib/ipc/game-details-ipc.js');

function registered({ loadGames = () => [], emulatorSources = {}, usageMap = {}, retroarchRoot = '', sent = [] } = {}) {
    const ipcMain = fakeIpcMain();
    const h = registerGameDetailsIpc({
        ipcMain,
        config: { get: (k, d) => (k === 'usage' ? usageMap : d) },
        log: () => {},
        emulatorSources,
        loadGames,
        defaultSteamRoot: () => '/steam',
        heroicConfigRoot: () => '/heroic',
        retroarchConfigRoot: () => retroarchRoot,
        sendToRenderer: (channel) => sent.push(channel),
    });
    return { ipcMain, h };
}

test('registerGameDetailsIpc — the details / filter / cover override channels', () => {
    const { ipcMain } = registered();
    assert.deepEqual(ipcMain.channels().sort(), [
        'clear-cover-override', 'clear-hero-override', 'get-game-details', 'get-game-facets', 'list-cover-images', 'set-art-from-screenshot',
        'set-cover-override',
    ]);
});

test('get-game-facets — every source\'s filter facts in one answer; a failing source is just left out', async () => {
    await withTempHome(async () => {
        const lists = { lutris: [{ id: 4, lastLaunchedAt: '2026-01-01T00:00:00Z' }], steam: null };
        const { ipcMain } = registered({ loadGames: (id) => {
            if (id === 'heroic') throw new Error('down');
            return lists[id] || [];
        } });
        const res = await ipcMain.invoke('get-game-facets');
        assert.equal(res.ok, true);
        assert.deepEqual(res.keys, { 'lutris-game-4': { platform: 'pc', played: true } });
        assert.deepEqual(res.retro, {});
    });
});

test('refreshGameMetadata — when the background refresh ends, the renderer is told to refetch the filter data', async () => {
    await withTempHome(async () => {
        const sent = [];
        const { h } = registered({ sent });
        await h.refreshGameMetadata();
        assert.deepEqual(sent, ['game-facets-changed']);
    });
});

test('get-game-details — the native playtime through loadGames of games-ipc (Steam)', async () => {
    const { h } = registered({ loadGames: (id) => (id === 'steam' ? [{ appid: '620', lastPlayed: 1700000000 }] : []) });
    const res = await h.getGameDetails({ kind: 'steam', key: 'steam-game-620', name: 'Portal 2', params: { appid: '620' } });
    assert.equal(res.ok, true);
    assert.deepEqual(res.native, { playtimeMs: null, lastPlayedAt: 1700000000000, label: 'Steam' });
});

test('get-game-details — RetroArch: its own runtime log of the ROM (the launcher\'s counter is shared, so none)', async () => {
    const root = tmpDir();
    writeFile(root, 'playlists/logs/Mesen/Bucky O\'Hare.lrtl', JSON.stringify({ runtime: '0:02:27', last_played: '2026-12-06 09:16:12' }));
    const { h } = registered({ retroarchRoot: root, usageMap: { 'retroarch-game': { count: 9, totalMs: 9e6 } } });
    const system = 'Nintendo - Nintendo Entertainment System';
    const res = await h.getGameDetails({
        kind: 'retroarch', key: `retroarch:${system}:Bucky O'Hare (USA)`, name: 'Bucky O\'Hare (USA)',
        params: { system, path: path.join(root, 'roms', 'Bucky O\'Hare.nes') },
    });
    assert.equal(res.ok, true);
    assert.deepEqual(res.native, { playtimeMs: 147000, lastPlayedAt: new Date(2026, 11, 6, 9, 16, 12).getTime(), label: 'RetroArch' });
    assert.equal(res.launcher, null);
});

test('set-art-from-screenshot — a screenshot the game\'s metadata lists becomes its cover / background; anything else refused', async () => {
    await withTempHome(async (home) => {
        const shotDir = path.join(home, 'shots');
        const shot = writeFile(shotDir, 'SCUS-97472_01.png', 'SHOT');
        const stray = writeFile(home, 'Documents/secret.png', 'NO');
        // a registry emulator whose descriptor names its screenshot folder (the metadata re-lists it on every call)
        const { h } = registered({ emulatorSources: { pcsx2: { screenshots: () => [{ dir: shotDir }] } } });
        const entry = { key: 'pcsx2-game-SCUS-97472', kind: 'pcsx2', params: { serial: 'SCUS-97472' }, name: 'SotC' };
        const cover = await h.setArtFromScreenshot({ ...entry, target: 'cover', path: shot });
        assert.equal(cover.ok, true);
        assert.equal(cover.dest, path.join(home, 'Pictures', 'launchers-launcher', 'covers', 'pcsx2', 'SCUS-97472.png'));
        const hero = await h.setArtFromScreenshot({ ...entry, target: 'hero', path: shot });
        assert.equal(hero.dest, path.join(home, 'Pictures', 'launchers-launcher', 'heroes', 'pcsx2', 'SCUS-97472.png'));
        const details = await h.getGameDetails(entry);
        assert.equal(details.metadata.hero, hero.dest);
        assert.equal(details.cover.override, cover.dest);

        assert.equal((await h.setArtFromScreenshot({ ...entry, target: 'hero', path: stray })).error, 'not-a-screenshot');
        assert.equal((await h.setArtFromScreenshot({ ...entry, kind: 'steam', target: 'hero', path: shot })).error, 'not-a-screenshot');
        assert.equal((await h.setArtFromScreenshot({ ...entry, target: 'wallpaper', path: shot })).error, 'invalid');
        assert.equal((await h.setArtFromScreenshot(null)).error, 'invalid');

        assert.deepEqual(await h.clearHeroOverride(entry.key), { ok: true, removed: 1 });
        assert.equal((await h.getGameDetails(entry)).hero.override, null);
        assert.equal((await h.getGameDetails(entry)).cover.override, cover.dest); // the cover stays
    });
});
