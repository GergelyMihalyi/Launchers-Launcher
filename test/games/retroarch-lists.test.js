'use strict';

// lib/games/retroarch-lists.js — the RetroArch lists of the Games panel with the duplicate / variant collapse on the way out.

const test = require('node:test');
const assert = require('node:assert/strict');
const { withTempHome } = require('../helpers/fs.js');
const { createRetroarchLists, retroPreferences } = require('../../lib/games/retroarch-lists.js');

const SNES = 'Nintendo - Super Nintendo Entertainment System';

function fakeConfig(values = {}) {
    return { get: (k, d) => (k in values ? values[k] : d) };
}

function lists({ grouped = true, config = fakeConfig(), games, all, ensure } = {}) {
    const system = games || [
        { label: 'Aladdin (Europe)', path: '/eu.sfc', cover: null },
        { label: 'Aladdin (USA)', path: '/copy/aladdin.smc', cover: null },
        { label: 'Aladdin (USA)', path: '/GAMES/Aladdin (USA).zip#Aladdin (USA).sfc', cover: '/c/us.png' },
        { label: 'Axelay (USA)', path: '/ax.sfc', cover: null },
    ];
    return createRetroarchLists({
        config,
        prefs: { getCoverDownload: () => true, getRetroOneVariant: () => grouped },
        log: () => {},
        safeList: async (label, fn) => ({ ok: true, items: await fn() }),
        downloadFile: async () => false,
        loadSystems: () => [{ system: SNES, count: 2 }],
        loadAll: async () => all || [{ system: SNES, games: system }],
        findGamesForSystem: () => system,
        retroarchConfigRoot: () => '/ra',
        ensureRetroarchThumbnails: ensure || (async () => 0),
        maxCoverIds: 60,
    });
}

test('listRetroarchGames — the copies of a ROM once, the variants of a title as one entry (USA first) with `variants`', async () => {
    await withTempHome(async () => {
        const items = (await lists().listRetroarchGames(SNES)).items;
        assert.deepEqual(items.map((g) => g.label), ['Aladdin (USA)', 'Axelay (USA)']);
        assert.equal(items[0].path, '/GAMES/Aladdin (USA).zip#Aladdin (USA).sfc', 'the copy named like the label stays');
        assert.deepEqual(items[0].variants.map((v) => v.label), ['Aladdin (USA)', 'Aladdin (Europe)']);
        assert.equal(items[1].variants, undefined);
    });
});

test('listRetroarchGames — with the switch off every variant shows (the copies still merge)', async () => {
    await withTempHome(async () => {
        const items = (await lists({ grouped: false }).listRetroarchGames(SNES)).items;
        assert.deepEqual(items.map((g) => g.label), ['Aladdin (Europe)', 'Aladdin (USA)', 'Axelay (USA)']);
    });
});

test('a pinned variant is the representative — read fresh on every call', async () => {
    await withTempHome(async () => {
        const values = {};
        const l = lists({ config: fakeConfig(values) });
        assert.equal((await l.listRetroarchGames(SNES)).items[0].label, 'Aladdin (USA)');
        values.favoriteGames = [{ key: `retroarch:${SNES}:Aladdin (Europe)`, name: 'Aladdin (Europe)' }];
        assert.equal((await l.listRetroarchGames(SNES)).items[0].label, 'Aladdin (Europe)');
        assert.equal((await l.listRetroarchAllGames()).items[0].games[0].label, 'Aladdin (Europe)');
    });
});

test('listRetroarchAllGames — every system collapsed', async () => {
    await withTempHome(async () => {
        const groups = (await lists().listRetroarchAllGames()).items;
        assert.deepEqual(groups[0].games.map((g) => g.label), ['Aladdin (USA)', 'Axelay (USA)']);
    });
});

test('retroPreferences — the pinned / collected labels per system + the paths carrying a per-ROM setting', () => {
    const pref = retroPreferences(fakeConfig({
        favoriteGames: [{ key: `retroarch:${SNES}:Aladdin (Europe)` }, { key: 'steam-game-620' }],
        gameCollections: [{ id: 'collection-a', games: [{ key: 'retroarch:Sega - Mega Drive - Genesis:Sonic (USA)' }] }],
        gameLaunchOptions: { 'retroarch-rom:/copy/aladdin.smc': '--x', 'steam-game-620': '-novid' },
        frameGenGames: { 'retroarch-rom:/fg.sfc': 2 },
    }));
    assert.deepEqual([...pref.labels.get(SNES)], ['Aladdin (Europe)']);
    assert.deepEqual([...pref.labels.get('Sega - Mega Drive - Genesis')], ['Sonic (USA)']);
    assert.deepEqual([...pref.paths].sort(), ['/copy/aladdin.smc', '/fg.sfc']);
    assert.notEqual(pref.sig, retroPreferences(fakeConfig({})).sig);
});

test('the copy carrying a per-ROM setting stays the launched one', async () => {
    await withTempHome(async () => {
        const config = fakeConfig({ gameLaunchOptions: { 'retroarch-rom:/copy/aladdin.smc': '--x' } });
        const items = (await lists({ config }).listRetroarchGames(SNES)).items;
        assert.equal(items[0].path, '/copy/aladdin.smc');
    });
});

test('ensureRetroarchGameCovers — each label with its ROM path (the picture may be listed under the file name)', async () => {
    let seen = null;
    const ensure = async (root, entries) => {
        seen = entries.map((e) => ({ ...e.params, name: e.name }));
        entries[0].cover = '/c/aladdin.png';
        return 1;
    };
    const res = await lists({ ensure }).ensureRetroarchGameCovers({ system: SNES, labels: ['Aladdin (USA)', 'Unknown'] });
    assert.deepEqual(seen, [
        { system: SNES, path: '/copy/aladdin.smc', name: 'Aladdin (USA)' },
        { system: SNES, path: undefined, name: 'Unknown' },
    ]);
    assert.deepEqual(res.items, [{ label: 'Aladdin (USA)', cover: '/c/aladdin.png' }]);
});
