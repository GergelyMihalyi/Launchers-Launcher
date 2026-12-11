'use strict';

// lib/recent/derived-recent-cache.js — the read-time "recently played" lists: one TTL cache entry per source, the background
// (stale-while-revalidate) refresh of the expensive ones, the invalidation by a `spawnGame()` appId. Fake fetch thunks, no library.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDerivedRecentCache, DERIVED_RECENT_TTL_MS } = require('../../lib/recent/derived-recent-cache.js');

// The background refresh timer may be late during the parallel full test run — instead of a fixed
// wait we wait for the condition (with an upper bound), so the test is not timing-dependent.
async function waitFor(cond, timeoutMs = 2000) {
    const until = Date.now() + timeoutMs;
    while (!cond()) {
        if (Date.now() > until) throw new Error('waitFor: timeout');
        await tick(5);
    }
}

test('nativeRecent — a closed session invalidates its read-time list (the appId convention)', () => {
    let calls = 0;
    const u = createDerivedRecentCache({
        fetchSteamRecent: () => [], fetchRetroarchRecent: () => [],
        emulatorFetchers: { ryujinx: () => { calls++; return []; } },
    });
    u.derivedRecentGames('ryujinx');
    u.derivedRecentGames('ryujinx');
    assert.equal(calls, 1);
    u.invalidateDerivedRecent('ryujinx-game-0100F2C0115B6000');
    u.derivedRecentGames('ryujinx');
    assert.equal(calls, 2);
});

test('derivedRecentGames — TTL cache: the second time it does not call fetch again', () => {
    let steamCalls = 0;
    const u = createDerivedRecentCache({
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
    const u = createDerivedRecentCache({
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
    const u = createDerivedRecentCache({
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
    const u = createDerivedRecentCache({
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
    const u = createDerivedRecentCache({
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
    const u = createDerivedRecentCache({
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

test('derivedRecentGames — backgroundSources: does NOT call a sync fetch, returns the old list, then refreshes in the background + signals once', async () => {
    let ppCalls = 0;
    let dsCalls = 0;
    let changed = 0;
    const u = createDerivedRecentCache({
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
    const u = createDerivedRecentCache({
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
    u.derivedRecentGames('pcsx2');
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
    const u = createDerivedRecentCache({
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

test('derivedRecentGames — backgroundSources: a failed refresh keeps the last good list (no "gone from the strip"), logged', async () => {
    let fail = false;
    let changed = 0;
    const lines = [];
    const u = createDerivedRecentCache({
        fetchSteamRecent: () => [],
        fetchRetroarchRecent: () => [],
        emulatorFetchers: { pcsx2: async () => { if (fail) throw new Error('scan resting'); return [{ key: 'pcsx2-game-a' }]; } },
        backgroundSources: ['pcsx2'],
        onDerivedChanged: () => { changed++; },
        log: (m) => lines.push(m),
    });
    u.derivedRecentGames('pcsx2');
    await waitFor(() => changed === 1);
    fail = true;
    u.invalidateDerivedRecent('pcsx2');
    assert.deepEqual(u.derivedRecentGames('pcsx2'), [{ key: 'pcsx2-game-a' }]);
    await waitFor(() => lines.length === 1);
    assert.deepEqual(u.derivedRecentGames('pcsx2'), [{ key: 'pcsx2-game-a' }]);
    assert.equal(changed, 1, 'no change pushed');
    assert.match(lines[0], /pcsx2.*the last list stays: scan resting/);
});
