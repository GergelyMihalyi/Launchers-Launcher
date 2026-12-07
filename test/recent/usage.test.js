'use strict';

// lib/recent/usage.js — the `usage`/`recentGames` bookkeeping + the launcher payload's `running` flag.
// The `createUsage()` factory gets an injectable `config` + fetch thunks; here we test it with an
// in-memory fake config (no disk, no real library).

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    createUsage, DERIVED_RECENT_TTL_MS, MAX_SESSION_MS, mergeRecentGameLists, withOwnLaunchTimes,
} = require('../../lib/recent/usage.js');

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

test('nativeRecent — a closed session invalidates its read-time list (the appId convention)', () => {
    let calls = 0;
    const u = createUsage({
        config: fakeConfig({}), fetchSteamRecent: () => [], fetchRetroarchRecent: () => [],
        emulatorFetchers: { ryujinx: () => { calls++; return []; } },
    });
    u.derivedRecentGames('ryujinx');
    u.derivedRecentGames('ryujinx');
    assert.equal(calls, 1);
    u.invalidateDerivedRecent('ryujinx-game-0100F2C0115B6000');
    u.derivedRecentGames('ryujinx');
    assert.equal(calls, 2);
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

test('derivedRecentGames — TTL cache: the second time it does not call fetch again', () => {
    let steamCalls = 0;
    const u = createUsage({
        config: fakeConfig({}),
        fetchSteamRecent: () => { steamCalls++; return [{ key: `s${steamCalls}` }]; },
        fetchRetroarchRecent: () => [],
    });
    assert.deepEqual(u.derivedRecentGames('steam'), [{ key: 's1' }]);
    assert.deepEqual(u.derivedRecentGames('steam'), [{ key: 's1' }]); // cache
    assert.equal(steamCalls, 1);

    u.invalidateDerivedRecent();
    assert.deepEqual(u.derivedRecentGames('steam'), [{ key: 's2' }]); // fresh fetch
    assert.equal(steamCalls, 2);
});

test('derivedRecentGames — fetch error -> empty list, does not throw', () => {
    const u = createUsage({
        config: fakeConfig({}),
        fetchSteamRecent: () => { throw new Error('no Steam'); },
        fetchRetroarchRecent: () => { throw new Error('no RetroArch'); },
        emulatorFetchers: {
            pcsx2: () => { throw new Error('no PCSX2'); },
            rpcs3: () => { throw new Error('no RPCS3'); },
            duckstation: () => { throw new Error('no DuckStation'); },
        },
    });
    assert.deepEqual(u.derivedRecentGames('steam'), []);
    assert.deepEqual(u.derivedRecentGames('retroarch'), []);
    assert.deepEqual(u.derivedRecentGames('pcsx2'), []);
    assert.deepEqual(u.derivedRecentGames('rpcs3'), []);
    assert.deepEqual(u.derivedRecentGames('duckstation'), []);
});

test('DERIVED_RECENT_TTL_MS — a positive number (exported)', () => {
    assert.ok(typeof DERIVED_RECENT_TTL_MS === 'number' && DERIVED_RECENT_TTL_MS > 0);
});

test('invalidateDerivedRecent(launcherId) — clears ONLY the given source, NOT the others', () => {
    let steamCalls = 0;
    let retroCalls = 0;
    const u = createUsage({
        config: fakeConfig({}),
        fetchSteamRecent: () => { steamCalls++; return [{ key: `s${steamCalls}` }]; },
        fetchRetroarchRecent: () => { retroCalls++; return [{ key: `r${retroCalls}` }]; },
    });
    u.derivedRecentGames('steam');
    u.derivedRecentGames('retroarch');
    assert.equal(steamCalls, 1);
    assert.equal(retroCalls, 1);

    u.invalidateDerivedRecent('steam');
    u.derivedRecentGames('steam');
    u.derivedRecentGames('retroarch');
    assert.equal(steamCalls, 2, 'the steam source got a fresh fetch');
    assert.equal(retroCalls, 1, 'the retroarch source was NOT queried again — it is still in the TTL window');
});

test('invalidateDerivedRecent — the appId conventions of spawnGame are merged correctly for the derived source', () => {
    let pcsx2Calls = 0;
    let retroCalls = 0;
    const u = createUsage({
        config: fakeConfig({}),
        fetchSteamRecent: () => [],
        fetchRetroarchRecent: () => { retroCalls++; return []; },
        emulatorFetchers: {
            pcsx2: () => { pcsx2Calls++; return []; },
        },
    });
    u.derivedRecentGames('pcsx2');
    u.derivedRecentGames('retroarch');
    assert.equal(pcsx2Calls, 1);
    assert.equal(retroCalls, 1);

    // Game-level appId (`<launcherId>-game-<id>`) -> merged into the matching source.
    u.invalidateDerivedRecent('pcsx2-game-42');
    u.derivedRecentGames('pcsx2');
    u.derivedRecentGames('retroarch');
    assert.equal(pcsx2Calls, 2);
    assert.equal(retroCalls, 1, 'retroarch stayed untouched');

    // RetroArch's special 'retroarch-game' literal -> 'retroarch' source.
    u.invalidateDerivedRecent('retroarch-game');
    u.derivedRecentGames('retroarch');
    assert.equal(retroCalls, 2);
});

test('invalidateDerivedRecent — an appId without a read-time list (e.g. Heroic/Dolphin) invalidates NOTHING', () => {
    let steamCalls = 0;
    const u = createUsage({
        config: fakeConfig({}),
        fetchSteamRecent: () => { steamCalls++; return []; },
        fetchRetroarchRecent: () => [],
    });
    u.derivedRecentGames('steam');
    assert.equal(steamCalls, 1);

    u.invalidateDerivedRecent('heroic-game-SomeGame');
    u.invalidateDerivedRecent('dolphin-game-SMNP77');
    u.invalidateDerivedRecent(null);
    u.derivedRecentGames('steam');
    assert.equal(steamCalls, 1, 'none of the non-derived appIds affects the steam cache');
});

test('invalidateDerivedRecent() — without an argument (backward compatible) clears ALL 6 sources', () => {
    let steamCalls = 0;
    let retroCalls = 0;
    const u = createUsage({
        config: fakeConfig({}),
        fetchSteamRecent: () => { steamCalls++; return []; },
        fetchRetroarchRecent: () => { retroCalls++; return []; },
    });
    u.derivedRecentGames('steam');
    u.derivedRecentGames('retroarch');
    u.invalidateDerivedRecent();
    u.derivedRecentGames('steam');
    u.derivedRecentGames('retroarch');
    assert.equal(steamCalls, 2);
    assert.equal(retroCalls, 2);
});

// Stale-while-revalidate background refresh.
const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
// The background refresh timer may be late during the parallel full test run — instead of a fixed
// wait we wait for the condition (with an upper bound), so the test is not timing-dependent.
async function waitFor(cond, timeoutMs = 2000) {
    const until = Date.now() + timeoutMs;
    while (!cond()) {
        if (Date.now() > until) throw new Error('waitFor: timeout');
        await tick(5);
    }
}

test('derivedRecentGames — backgroundSources: does NOT call a sync fetch, returns the old list, then refreshes in the background + signals once', async () => {
    let ppCalls = 0;
    let dsCalls = 0;
    let changed = 0;
    const u = createUsage({
        config: fakeConfig({}),
        fetchSteamRecent: () => [{ key: 'steam' }],
        fetchRetroarchRecent: () => [],
        emulatorFetchers: {
            ppsspp: () => { ppCalls++; return [{ key: 'pp' }]; },
            duckstation: async () => { dsCalls++; return [{ key: 'ds' }]; }, // a Promise is fine
        },
        backgroundSources: ['ppsspp', 'duckstation'],
        onDerivedChanged: () => { changed++; },
    });
    assert.deepEqual(u.derivedRecentGames('ppsspp'), []); // no data yet, does not block
    assert.deepEqual(u.derivedRecentGames('duckstation'), []);
    assert.deepEqual(u.derivedRecentGames('steam'), [{ key: 'steam' }]); // non-background source: synchronous
    assert.equal(ppCalls, 0);
    await waitFor(() => changed >= 1);
    assert.equal(ppCalls, 1);
    assert.equal(dsCalls, 1);
    assert.equal(changed, 1, 'the two changes are a single signal');
    assert.deepEqual(u.derivedRecentGames('ppsspp'), [{ key: 'pp' }]);
    assert.deepEqual(u.derivedRecentGames('duckstation'), [{ key: 'ds' }]);
    assert.equal(ppCalls, 1, 'fresh cache → no new fetch');
});

test('derivedRecentGames — backgroundSources: a repeated call during the pending period does not reschedule, an unchanged list does not signal', async () => {
    let calls = 0;
    let changed = 0;
    const u = createUsage({
        config: fakeConfig({}),
        fetchSteamRecent: () => [],
        fetchRetroarchRecent: () => [],
        emulatorFetchers: {
            pcsx2: () => { calls++; return [{ key: 'p' }]; },
        },
        backgroundSources: ['pcsx2'],
        onDerivedChanged: () => { changed++; },
    });
    u.derivedRecentGames('pcsx2');
    u.derivedRecentGames('pcsx2');
    u.globalRecentGames();
    await waitFor(() => changed >= 1);
    assert.equal(calls, 1);
    assert.equal(changed, 1);
    u.invalidateDerivedRecent('pcsx2');
    assert.deepEqual(u.derivedRecentGames('pcsx2'), [{ key: 'p' }]); // stale value at once
    await waitFor(() => calls >= 2);
    await tick(20); // let the running refresh round finish (so a possible false signal would show)
    assert.equal(calls, 2);
    assert.equal(changed, 1, 'the same list → no new signal');
});

test('derivedRecentGames — backgroundSources: fetch error → empty list, does not throw', async () => {
    const u = createUsage({
        config: fakeConfig({}),
        fetchSteamRecent: () => [],
        fetchRetroarchRecent: () => [],
        emulatorFetchers: {
            rpcs3: () => { throw new Error('no RPCS3'); },
        },
        backgroundSources: ['rpcs3'],
    });
    assert.deepEqual(u.derivedRecentGames('rpcs3'), []);
    await tick(20);
    assert.deepEqual(u.derivedRecentGames('rpcs3'), []);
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
