'use strict';

// lib/recent/usage.js — the `usage`/`recentGames` bookkeeping + the launcher payload's `running` flag.
// The `createUsage()` factory gets an injectable `config` + fetch thunks; here we test it with an
// in-memory fake config (no disk, no real library).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createUsage, MAX_SESSION_MS, mergeRecentGameLists, withOwnLaunchTimes } = require('../../lib/recent/usage.js');

function fakeConfig(initial = {}) {
    const store = JSON.parse(JSON.stringify(initial));
    return {
        store,
        get: (key, fallback) => (key in store ? store[key] : fallback),
        set: (key, val) => { store[key] = val; },
        patch: (key, partial) => {
            store[key] = { ...(store[key] && typeof store[key] === 'object' ? store[key] : {}), ...partial };
        },
    };
}

test('decorateLaunchers — `running` for every launcher, from the runningIds Set', () => {
    const u = createUsage({ config: fakeConfig({}), fetchSteamRecent: () => [], fetchRetroarchRecent: () => [] });
    const out = u.decorateLaunchers([{ id: 'steam' }, { id: 'heroic' }], new Set(['heroic']));
    assert.deepEqual(out, [{ id: 'steam', running: false }, { id: 'heroic', running: true }]);
});

test('globalRecentGames — the derived sources (steam / pcsx2 / rpcs3 / duckstation …) + the stored recentGames, newest first', () => {
    const at = (d) => `2026-0${d}-01T00:00:00.000Z`;
    const config = fakeConfig({ recentGames: { heroic: [{ key: 'heroic-game-x', name: 'X', lastLaunchedAt: at(5) }] } });
    const u = createUsage({
        config, fetchSteamRecent: () => [{ key: 's1', lastLaunchedAt: at(1) }], fetchRetroarchRecent: () => [],
        emulatorFetchers: {
            pcsx2: () => [{ key: 'pcsx2-game-SCUS-97472', lastLaunchedAt: at(4) }],
            rpcs3: () => [{ key: 'rpcs3-game-BCES00510', lastLaunchedAt: at(3) }],
            duckstation: () => [{ key: 'duckstation-game-SLUS-00821', lastLaunchedAt: at(2) }],
        },
    });
    assert.deepEqual(u.globalRecentGames(10).map((g) => g.key),
        ['heroic-game-x', 'pcsx2-game-SCUS-97472', 'rpcs3-game-BCES00510', 'duckstation-game-SLUS-00821', 's1']);
});

test('recordUsage — increment + timestamp, another id untouched', () => {
    const config = fakeConfig({ usage: { heroic: { count: 5, lastLaunchedAt: 'x' } } });
    const u = createUsage({ config, fetchSteamRecent: () => [], fetchRetroarchRecent: () => [] });
    u.recordUsage('steam');
    u.recordUsage('steam');
    assert.equal(config.store.usage.steam.count, 2);
    assert.equal(config.store.usage.heroic.count, 5);
});

test('recordUsage — preserves the playtime fields (spread ...prev)', () => {
    const config = fakeConfig({ usage: { steam: { count: 1, lastLaunchedAt: 'x', totalMs: 999, lastSessionMs: 111 } } });
    const u = createUsage({ config, fetchSteamRecent: () => [], fetchRetroarchRecent: () => [] });
    u.recordUsage('steam');
    assert.equal(config.store.usage.steam.count, 2);
    assert.equal(config.store.usage.steam.totalMs, 999);
    assert.equal(config.store.usage.steam.lastSessionMs, 111);
});

test('recordUsage — the shown name is kept in the entry; a later launch without one keeps it', () => {
    const config = fakeConfig({});
    const u = createUsage({ config, fetchSteamRecent: () => [], fetchRetroarchRecent: () => [] });
    u.recordUsage('pcsx2-game-SLUS-21548', 'Okami');
    u.recordUsage('pcsx2-game-SLUS-21548');
    assert.equal(config.store.usage['pcsx2-game-SLUS-21548'].name, 'Okami');
    assert.equal(config.store.usage['pcsx2-game-SLUS-21548'].count, 2);
    u.recordUsage('lutris', '');
    assert.equal('name' in config.store.usage.lutris, false);
});

test('recordUsageDuration — additive totalMs + lastSessionMs, count/lastLaunchedAt untouched', () => {
    const config = fakeConfig({ usage: { steam: { count: 3, lastLaunchedAt: 'ts' } } });
    const u = createUsage({ config, fetchSteamRecent: () => [], fetchRetroarchRecent: () => [] });
    assert.equal(u.recordUsageDuration('steam', 60000), 60000);
    assert.equal(u.recordUsageDuration('steam', 90000), 150000); // the new total
    assert.equal(config.store.usage.steam.totalMs, 150000);
    assert.equal(config.store.usage.steam.lastSessionMs, 90000);
    assert.equal(config.store.usage.steam.count, 3);
    assert.equal(config.store.usage.steam.lastLaunchedAt, 'ts');
});

test('recordUsageDuration — sanity guard: 0 / negative / > 24 h / NaN dropped', () => {
    const config = fakeConfig({});
    const u = createUsage({ config, fetchSteamRecent: () => [], fetchRetroarchRecent: () => [] });
    assert.equal(u.recordUsageDuration('a', 0), null);
    u.recordUsageDuration('a', -5);
    u.recordUsageDuration('a', MAX_SESSION_MS + 1);
    u.recordUsageDuration('a', NaN);
    u.recordUsageDuration('', 1000);
    assert.equal(config.store.usage, undefined);
});

test('recordRecentGame — ANY launcherId WRITES, EXCEPT steam/retroarch/pcsx2 (those are derived at read time)', () => {
    const config = fakeConfig({});
    const u = createUsage({ config, fetchSteamRecent: () => [], fetchRetroarchRecent: () => [] });

    assert.equal(u.recordRecentGame({ launcherId: 'steam', key: 'steam-game-1' }), false);
    assert.equal(u.recordRecentGame({ launcherId: 'retroarch', key: 'retroarch-game' }), false);
    assert.equal(u.recordRecentGame({ launcherId: 'pcsx2', key: 'pcsx2-game-SCUS-97472' }), false);
    assert.equal(u.recordRecentGame({ launcherId: 'rpcs3', key: 'rpcs3-game-BCES00510' }), false);
    assert.equal(u.recordRecentGame({ launcherId: 'duckstation', key: 'duckstation-game-SLUS-00821' }), false);
    assert.equal(u.recordRecentGame(null), false);
    assert.equal(u.recordRecentGame({ launcherId: 'heroic' }), false); // no key
    assert.equal(config.store.recentGames, undefined);

    const ok = u.recordRecentGame({
        launcherId: 'heroic', key: 'heroic-game-x', name: 'X', kind: 'heroic', params: { appName: 'x', runner: 'gog' },
    });
    assert.equal(ok, true);
    assert.equal(config.store.recentGames.heroic[0].key, 'heroic-game-x');
    assert.equal(config.store.recentGames.heroic[0].cover, null);

    // Ryujinx — a launcherId other than Heroic also writes,
    // under its own `recentGames.<launcherId>` key.
    const ok2 = u.recordRecentGame({
        launcherId: 'ryujinx', key: 'ryujinx-game-y', name: 'Y', kind: 'ryujinx', params: { path: '/roms/y.xci', titleId: null },
    });
    assert.equal(ok2, true);
    assert.equal(config.store.recentGames.ryujinx[0].key, 'ryujinx-game-y');
});

test('globalRecentGames — merge steam+retro+heroic, key-dedup, sorted by lastLaunchedAt', () => {
    const config = fakeConfig({
        recentGames: {
            heroic: [
                { key: 'heroic-game-h1', name: 'H1', lastLaunchedAt: '2026-03-10T12:00:00.000Z' },
                { key: 'heroic-game-h2', name: 'H2', lastLaunchedAt: '2026-01-01T00:00:00.000Z' },
            ],
        },
    });
    const u = createUsage({
        config,
        fetchSteamRecent: () => [
            { key: 'steam-game-1', name: 'S1', lastLaunchedAt: '2026-03-11T00:00:00.000Z' },
            { key: 'heroic-game-h1', name: 'dup', lastLaunchedAt: '2020-01-01T00:00:00.000Z' }, // dedup: heroic came first
        ],
        fetchRetroarchRecent: () => [
            { key: 'retroarch:NES:Metroid', name: 'Metroid', lastLaunchedAt: '2026-03-09T00:00:00.000Z' },
        ],
    });
    const out = u.globalRecentGames(3);
    assert.deepEqual(out.map((g) => g.key), ['steam-game-1', 'heroic-game-h1', 'retroarch:NES:Metroid']);
    assert.equal(out.length, 3);
});

test('globalRecentGames — the pcsx2 derived source is mixed in too', () => {
    const u = createUsage({
        config: fakeConfig({}),
        fetchSteamRecent: () => [{ key: 's', name: 'S', lastLaunchedAt: '2026-01-01T00:00:00.000Z' }],
        fetchRetroarchRecent: () => [],
        emulatorFetchers: {
            pcsx2: () => [{ key: 'pcsx2-game-SCUS-97472', name: 'SotC', lastLaunchedAt: '2026-02-01T00:00:00.000Z' }],
        },
    });
    assert.deepEqual(u.globalRecentGames(5).map((g) => g.key), ['pcsx2-game-SCUS-97472', 's']);
});

test('globalRecentGames — the rpcs3 derived source is mixed in too', () => {
    const u = createUsage({
        config: fakeConfig({}),
        fetchSteamRecent: () => [{ key: 's', name: 'S', lastLaunchedAt: '2026-01-01T00:00:00.000Z' }],
        fetchRetroarchRecent: () => [],
        emulatorFetchers: {
            rpcs3: () => [{ key: 'rpcs3-game-BCES00510', name: 'GoW3', lastLaunchedAt: '2026-09-14T14:39:19.000Z' }],
        },
    });
    assert.deepEqual(u.globalRecentGames(5).map((g) => g.key), ['rpcs3-game-BCES00510', 's']);
});

test('globalRecentGames — the duckstation derived source is mixed in too', () => {
    const u = createUsage({
        config: fakeConfig({}),
        fetchSteamRecent: () => [{ key: 's', name: 'S', lastLaunchedAt: '2026-01-01T00:00:00.000Z' }],
        fetchRetroarchRecent: () => [],
        emulatorFetchers: {
            duckstation: () => [
                { key: 'duckstation-game-SLUS-00821', name: 'SFA3', lastLaunchedAt: '2026-09-14T14:39:19.000Z' },
            ],
        },
    });
    assert.deepEqual(u.globalRecentGames(5).map((g) => g.key), ['duckstation-game-SLUS-00821', 's']);
});

test('globalRecentGames — mixes in EVERY stored (non-derived) recentGames source (heroic AND ryujinx AND cemu, not just heroic)', () => {
    const u = createUsage({
        config: fakeConfig({
            recentGames: {
                heroic: [{ key: 'heroic-game-h1', name: 'H1', lastLaunchedAt: '2026-01-01T00:00:00.000Z' }],
                ryujinx: [{ key: 'ryujinx-game-r1', name: 'R1', lastLaunchedAt: '2026-02-01T00:00:00.000Z' }],
                cemu: [{ key: 'cemu-game-c1', name: 'C1', lastLaunchedAt: '2026-03-01T00:00:00.000Z' }],
            },
        }),
        fetchSteamRecent: () => [],
        fetchRetroarchRecent: () => [],
    });
    assert.deepEqual(
        u.globalRecentGames(5).map((g) => g.key),
        ['cemu-game-c1', 'ryujinx-game-r1', 'heroic-game-h1'],
    );
});

// `nativeRecent` (Ryujinx, Cemu): the launch-time list is still booked AND their own bookkeeping is merged in at read time.
test('nativeRecent — recordRecentGame still books, globalRecentGames merges both lists (the newer of a game wins)', () => {
    const config = fakeConfig({
        usage: { 'ryujinx-game-0100F2C0115B6000': { lastLaunchedAt: '2026-12-03T21:10:55.000Z' } },
        recentGames: { ryujinx: [
            { key: 'ryujinx-game-p:0e4d97d5a4720540', name: 'No title id', lastLaunchedAt: '2026-12-01T10:00:00.000Z' },
            { key: 'ryujinx-game-0100F2C0115B6000', name: 'TotK', lastLaunchedAt: '2026-12-03T21:10:55.000Z' },
        ] },
    });
    const u = createUsage({
        config, fetchSteamRecent: () => [], fetchRetroarchRecent: () => [],
        emulatorFetchers: {
            // a later own record (Ryujinx wrote it at the start) + a game played OUTSIDE the launcher
            ryujinx: () => [
                { key: 'ryujinx-game-0100F2C0115B6000', name: 'TotK', lastLaunchedAt: '2026-12-03T21:11:06.000Z' },
                { key: 'ryujinx-game-01008CF01BAAC000', name: 'EoW', lastLaunchedAt: '2026-12-02T19:12:15.000Z' },
            ],
            cemu: () => [{ key: 'cemu-game-0005000010143600', name: 'WW', lastLaunchedAt: '2026-09-14T07:40:00.000Z' }],
        },
    });
    assert.deepEqual(u.globalRecentGames(10).map((g) => [g.key, g.lastLaunchedAt]), [
        ['ryujinx-game-0100F2C0115B6000', '2026-12-03T21:11:06.000Z'],
        ['ryujinx-game-01008CF01BAAC000', '2026-12-02T19:12:15.000Z'],
        ['ryujinx-game-p:0e4d97d5a4720540', '2026-12-01T10:00:00.000Z'],
        ['cemu-game-0005000010143600', '2026-09-14T07:40:00.000Z'],
    ]);
    assert.equal(u.recordRecentGame({ launcherId: 'cemu', key: 'cemu-game-x', name: 'X', kind: 'cemu', params: {} }), true);
    assert.equal(config.store.recentGames.cemu[0].key, 'cemu-game-x');
});

test('mergeRecentGameLists — the extracted core of globalRecentGames, can be called on its own (for the main.js Lutris merge)', () => {
    const lists = [
        [{ key: 'a', name: 'A', lastLaunchedAt: '2026-01-01T00:00:00.000Z' }],
        [
            { key: 'b', name: 'B', lastLaunchedAt: '2026-02-01T00:00:00.000Z' },
            { key: 'a', name: 'dup', lastLaunchedAt: '2020-01-01T00:00:00.000Z' }, // dedup: the first "a" wins
        ],
    ];
    assert.deepEqual(mergeRecentGameLists(lists, 5).map((g) => g.key), ['b', 'a']);
    assert.equal(mergeRecentGameLists(lists, 1).length, 1);
});

test('globalRecentGames — an entry without lastLaunchedAt goes to the end of the list', () => {
    const u = createUsage({
        config: fakeConfig({ recentGames: { heroic: [{ key: 'h', name: 'H' }] } }),
        fetchSteamRecent: () => [{ key: 's', name: 'S', lastLaunchedAt: '2026-01-01T00:00:00.000Z' }],
        fetchRetroarchRecent: () => [],
    });
    assert.deepEqual(u.globalRecentGames(5).map((g) => g.key), ['s', 'h']);
});

test('globalRecentGames — our own launch time is the floor of a derived entry (a force-closed RecompLauncher session never booked)', () => {
    // Real case (2026-12-05): HeyListen played today through RecompLauncher, closed with PS + Select → its `last_played` stayed at the
    // day before, and the fresher RetroArch / Steam / Heroic games pushed it out of the list.
    const u = createUsage({
        config: fakeConfig({
            usage: {
                'recomplauncher-game-heylisten': { count: 8, lastLaunchedAt: '2026-12-05T14:30:31.499Z' },
                'steam-game-1': { count: 1, lastLaunchedAt: '2026-11-01T00:00:00.000Z' }, // older than Steam's own → Steam's stays
            },
            recentGames: { heroic: [{ key: 'heroic-game-x', name: 'X', lastLaunchedAt: '2026-12-04T21:25:38.761Z' }] },
        }),
        fetchSteamRecent: () => [{ key: 'steam-game-1', name: 'S', lastLaunchedAt: '2026-12-04T17:41:26.000Z' }],
        fetchRetroarchRecent: () => [{ key: 'retroarch:snes:A', name: 'A', lastLaunchedAt: '2026-12-05T09:02:02.745Z' }],
        emulatorFetchers: {
            recomplauncher: () => [
                { key: 'recomplauncher-game-heylisten', name: 'HeyListen', lastLaunchedAt: '2026-12-04T11:08:31.000Z' },
                { key: 'recomplauncher-game-totk', name: 'TotK', lastLaunchedAt: '2026-12-03T21:46:27.000Z' },
            ],
        },
    });
    const out = u.globalRecentGames(3);
    assert.deepEqual(out.map((g) => g.key), ['recomplauncher-game-heylisten', 'retroarch:snes:A', 'heroic-game-x']);
    assert.equal(out[0].lastLaunchedAt, '2026-12-05T14:30:31.499Z');
    assert.equal(u.globalRecentGames(5).find((g) => g.key === 'steam-game-1').lastLaunchedAt, '2026-12-04T17:41:26.000Z');
});

test('globalRecentGames — RetroArch: the latest own launch is the floor of THAT ROM\'s history entry (the history was not rewritten)', () => {
    // Real case (2026-12-08): Home Alone, already on top of RetroArch's history, launched again — RetroArch leaves the file (its mtime is
    // the entry's time) as it was the day before, and a Heroic game launched in between stayed first.
    const config = fakeConfig({
        usage: { 'retroarch-game': { count: 9, lastLaunchedAt: '2026-12-07T19:55:46.007Z', path: '/nes/Home Alone.nes' } },
        recentGames: { heroic: [{ key: 'heroic-game-x', name: 'X', lastLaunchedAt: '2026-12-08T10:00:00.000Z' }] },
    });
    const history = [
        { key: 'retroarch:NES:Home Alone', name: 'Home Alone', kind: 'retroarch', params: { system: 'NES', path: '/nes/Home Alone.nes' },
            lastLaunchedAt: '2026-12-07T19:55:46.481Z' },
        { key: 'retroarch:MD:College Slam', name: 'College Slam', kind: 'retroarch', params: { system: 'MD', path: '/md/cs.zip#cs.gen' },
            lastLaunchedAt: '2026-12-07T19:55:45.481Z' },
    ];
    const u = createUsage({ config, fetchSteamRecent: () => [], fetchRetroarchRecent: () => history });
    assert.equal(u.globalRecentGames(3)[0].key, 'heroic-game-x', 'before the launch: the history time');
    u.recordUsage('retroarch-game', undefined, '/nes/Home Alone.nes');
    const out = u.globalRecentGames(3);
    assert.deepEqual(out.map((g) => g.key), ['retroarch:NES:Home Alone', 'heroic-game-x', 'retroarch:MD:College Slam']);
    assert.equal(config.store.usage['retroarch-game'].path, '/nes/Home Alone.nes');
    assert.equal(config.store.usage['retroarch-game'].count, 10);
});

test('withOwnLaunchTimes — RetroArch: only the entry of the shared entry\'s `path` gets its time; no path / another kind → unchanged', () => {
    const ra = (p) => ({ key: `retroarch:S:${p}`, kind: 'retroarch', params: { system: 'S', path: p }, lastLaunchedAt: '2026-01-01T00:00:00.000Z' });
    const shared = { 'retroarch-game': { lastLaunchedAt: '2026-03-01T00:00:00.000Z', path: '/a' } };
    const [a, b] = withOwnLaunchTimes([ra('/a'), ra('/b')], shared);
    assert.equal(a.lastLaunchedAt, '2026-03-01T00:00:00.000Z');
    assert.equal(b.lastLaunchedAt, '2026-01-01T00:00:00.000Z');
    assert.equal(withOwnLaunchTimes([ra('/a')], { 'retroarch-game': { lastLaunchedAt: '2026-03-01T00:00:00.000Z' } })[0].lastLaunchedAt,
        '2026-01-01T00:00:00.000Z', 'an entry booked before the path was kept');
    const other = { ...ra('/a'), kind: 'steam' };
    assert.equal(withOwnLaunchTimes([other], shared)[0], other);
    const noParams = { key: 'retroarch:S:x', kind: 'retroarch', lastLaunchedAt: '2026-01-01T00:00:00.000Z' };
    assert.equal(withOwnLaunchTimes([noParams], shared)[0], noParams);
});

test('withOwnLaunchTimes — our own fresher launch is a real time: an estimated RetroArch entry loses its `timeEstimated`', () => {
    const est = { key: 'retroarch:S:/a', kind: 'retroarch', params: { system: 'S', path: '/a' }, lastLaunchedAt: '1970-01-01T00:00:00.001Z',
        timeEstimated: true };
    const [own] = withOwnLaunchTimes([est], { 'retroarch-game': { lastLaunchedAt: '2026-03-01T00:00:00.000Z', path: '/a' } });
    assert.equal(own.lastLaunchedAt, '2026-03-01T00:00:00.000Z');
    assert.equal('timeEstimated' in own, false);
    assert.equal(withOwnLaunchTimes([est], {})[0], est, 'no own launch → the estimate stays');
});

test('withOwnLaunchTimes — the fresher time wins; no / older / broken own launch leaves the entry (the same object)', () => {
    const e = (key, at) => ({ key, name: key, lastLaunchedAt: at });
    const stale = e('a-game-1', '2026-01-01T00:00:00.000Z');
    const fresh = e('a-game-2', '2026-06-01T00:00:00.000Z');
    const noTime = { key: 'a-game-3', name: 'N' };
    const unknown = e('a-game-4', '2026-01-01T00:00:00.000Z');
    const broken = e('a-game-5', '2026-01-01T00:00:00.000Z');
    const usageMap = {
        'a-game-1': { lastLaunchedAt: '2026-03-01T00:00:00.000Z' },
        'a-game-2': { lastLaunchedAt: '2026-03-01T00:00:00.000Z' },
        'a-game-3': { lastLaunchedAt: '2026-03-01T00:00:00.000Z' },
        'a-game-5': { lastLaunchedAt: 'not a date', count: 2 },
    };
    const out = withOwnLaunchTimes([stale, fresh, noTime, unknown, broken, null], usageMap);
    assert.equal(out[0].lastLaunchedAt, '2026-03-01T00:00:00.000Z');
    assert.equal(stale.lastLaunchedAt, '2026-01-01T00:00:00.000Z', 'the cached entry is not mutated');
    assert.equal(out[1], fresh);
    assert.equal(out[2].lastLaunchedAt, '2026-03-01T00:00:00.000Z');
    assert.equal(out[3], unknown);
    assert.equal(out[4], broken);
    assert.equal(out[5], null);
    assert.deepEqual(withOwnLaunchTimes(undefined, usageMap), []);
    assert.deepEqual(withOwnLaunchTimes([stale], null), [stale]);
    // a prototype key is not an own launch
    assert.equal(withOwnLaunchTimes([e('constructor', '2026-01-01T00:00:00.000Z')], {})[0].lastLaunchedAt, '2026-01-01T00:00:00.000Z');
});

test('createUsage — exposes the favorites (lib/recent/favorite-games.js) on the same object', () => {
    const u = createUsage({ config: fakeConfig({ favoriteGames: [{ key: 'a', name: 'A' }] }), fetchSteamRecent: () => [], fetchRetroarchRecent: () => [] });
    assert.deepEqual(u.getFavoriteGames().map((f) => f.key), ['a']);
    assert.equal(typeof u.toggleFavoriteGame, 'function');
    assert.equal(typeof u.setFavoriteOrder, 'function');
});

test('todayPlaytimeMs — session lengths accumulate onto today; a record with an old date starts from 0', () => {
    const config = fakeConfig({});
    const u = createUsage({ config, fetchSteamRecent: () => [], fetchRetroarchRecent: () => [] });
    assert.equal(u.todayPlaytimeMs(), 0);
    u.recordUsageDuration('steam', 60000);
    u.recordUsageDuration('pcsx2', 30000);
    assert.equal(u.todayPlaytimeMs(), 90000);
    assert.equal(u.recordUsageDuration('steam', 0), null); // an invalid length does not count
    assert.equal(u.todayPlaytimeMs(), 90000);
    config.store.playtimeToday = { date: '2000-01-01', ms: 999999 }; // yesterday's record
    assert.equal(u.todayPlaytimeMs(), 0);
    u.recordUsageDuration('steam', 1000);
    assert.equal(u.todayPlaytimeMs(), 1000);
});
