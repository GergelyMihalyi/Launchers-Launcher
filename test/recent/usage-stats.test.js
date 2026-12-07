'use strict';

// lib/recent/usage-stats.js — the read-only views of the `usage` bookkeeping: the Statistics rows + the Games panel's sort data.

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildUsageStats, buildGamesSortStats } = require('../../lib/recent/usage-stats.js');

const fakeConfig = (store) => ({ get: (key, fallback) => (key in store ? store[key] : fallback) });

/** The Playtime view's rows by key → name (buildUsageStats with empty Steam / Heroic libraries unless given). */
function statsNames(store, { launchers = [], steam = [], heroic = [] } = {}) {
    const rows = buildUsageStats({
        config: fakeConfig(store), launchers,
        findSteamGames: () => steam, defaultSteamRoot: () => '/steam',
        findHeroicGames: () => heroic, heroicConfigRoot: () => '/heroic',
    });
    return Object.fromEntries(rows.map((r) => [r.key, [r.kind, r.name]]));
}

test('buildUsageStats — names: launcher, library lookup, the booked name, then the stored lists, then "<launcher> · <id>"', () => {
    const used = { count: 1, lastLaunchedAt: 'ts' };
    const names = statsNames({
        usage: {
            pcsx2: used,
            'retroarch-game': used,
            'steam-game-620': used,
            'steam-game-999': { ...used, name: 'Uninstalled Game' },
            'heroic-game-Fortnite': used,
            'pcsx2-game-SLUS-21548': { ...used, name: 'Okami' },
            'ryujinx-game-0100': used,
            'lutris-game-7': used,
            'custom-game-abc': used,
            'dolphin-game-GALE01': used,
            'cemu-game-0005': used,
            'mystery-key': used,
        },
        recentGames: { ryujinx: [{ key: 'ryujinx-game-0100', name: 'Metroid Dread' }], lutris: [{ key: 'lutris-game-7', name: 'lutris-game-7' }] },
        favoriteGames: [{ key: 'lutris-game-7', name: 'Diablo II' }],
        gameCollections: [{ id: 'collection-1', name: 'RPG', games: [{ key: 'custom-game-abc', name: 'Homebrew' }] }],
    }, {
        launchers: [{ id: 'pcsx2', name: 'PCSX2' }, { id: 'dolphin', name: 'Dolphin' }],
        steam: [{ appid: 620, name: 'Portal 2' }],
        heroic: [{ appName: 'Fortnite', name: 'Fortnite (Epic)' }],
    });
    assert.deepEqual(names, {
        pcsx2: ['launcher', 'PCSX2'],
        'retroarch-game': ['retroarch', null],
        'steam-game-620': ['steam', 'Portal 2'],
        'steam-game-999': ['steam', 'Uninstalled Game'],
        'heroic-game-Fortnite': ['heroic', 'Fortnite (Epic)'],
        'pcsx2-game-SLUS-21548': ['pcsx2', 'Okami'],
        'ryujinx-game-0100': ['ryujinx', 'Metroid Dread'],
        'lutris-game-7': ['lutris', 'Diablo II'], // the recent entry whose name is just its key is skipped
        'custom-game-abc': ['custom', 'Homebrew'],
        'dolphin-game-GALE01': ['dolphin', 'Dolphin · GALE01'],
        'cemu-game-0005': ['cemu', 'cemu · 0005'], // its launcher is no longer added
        'mystery-key': ['unknown', 'mystery-key'],
    });
});

test('buildUsageStats — the counters of a row; a broken entry is skipped; a throwing library lookup falls back to the own name', () => {
    const lines = [];
    const rows = buildUsageStats({
        config: fakeConfig({ usage: { 'steam-game-1': { count: 3, totalMs: 60000, lastSessionMs: 1000, lastLaunchedAt: 'ts', name: 'Own' }, bad: null } }),
        launchers: [], log: (m) => lines.push(m),
        findSteamGames: () => { throw new Error('no library'); }, defaultSteamRoot: () => '/steam',
        findHeroicGames: () => [], heroicConfigRoot: () => '/heroic',
    });
    assert.deepEqual(rows, [{ key: 'steam-game-1', kind: 'steam', name: 'Own', count: 3, totalMs: 60000, lastSessionMs: 1000, lastLaunchedAt: 'ts' }]);
    assert.deepEqual(lines, ['Statistics: Steam name resolution error: no library']);
});

test('buildGamesSortStats — only game keys with a launch or playtime; "first seen" adds `added` (0 = baseline, skipped)', () => {
    const at = '2026-12-01T10:00:00.000Z';
    const stats = buildGamesSortStats({
        'steam-game-1': { lastLaunchedAt: at, totalMs: 5000 },
        'pcsx2-game-X': { totalMs: 100 },
        'heroic-game-never': { count: 1 },
        pcsx2: { lastLaunchedAt: at, totalMs: 1 },
        'dolphin-game-broken': null,
    }, { 'steam-game-1': 111, 'ryujinx-game-new': 222, 'cemu-game-base': 0 });
    assert.deepEqual(stats, {
        'steam-game-1': { at: Date.parse(at), totalMs: 5000, added: 111 },
        'pcsx2-game-X': { at: 0, totalMs: 100, added: 0 },
        'ryujinx-game-new': { at: 0, totalMs: 0, added: 222 },
    });
    assert.deepEqual(buildGamesSortStats(null), {});
});
