'use strict';

// lib/launch/launch-session.js — the session record of the launch state machine (playtime + the running game). The full flow (spawn →
// close → app-closed) is walked in launch-controller.test.js; here the part on its own, with a fake clock.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLaunchSession, windowQueries } = require('../../lib/launch/launch-session.js');

function makeSession(over = {}) {
    let t = 1000;
    const pushes = [];
    const booked = [];
    const session = createLaunchSession({
        now: () => t,
        recordUsageDuration: (id, ms) => { booked.push({ id, ms }); return 5000 + ms; },
        todayPlaytimeMs: () => 42,
        sendToRenderer: (ch, payload) => pushes.push({ ch, payload }),
        activateWindow: async () => false,
        log: () => {},
        ...over,
    });
    return { session, pushes, booked, advance: (ms) => { t += ms; } };
}

test('windowQueries — WM match, name, then the flatpak app id (or the command name), no duplicates', () => {
    assert.deepEqual(windowQueries('flatpak', ['run', 'org.x.App'], { wmMatch: 'x', name: 'X Game' }), ['x', 'X Game', 'org.x.App']);
    assert.deepEqual(windowQueries('/usr/bin/heroic', [], { name: 'heroic' }), ['heroic']);
    assert.deepEqual(windowQueries('', [], null), []);
});

test('windowQueries — no meta (a derived source: RPCS3, Steam …): the shown launch name before the app id', () => {
    // RPCS3 runs with its GUI: the app id matches the main window too, the game window's caption carries the title.
    assert.deepEqual(windowQueries('flatpak', ['run', 'net.rpcs3.RPCS3', '/g/EBOOT.BIN'], undefined, "Demon's Souls"),
        ["Demon's Souls", 'net.rpcs3.RPCS3']);
    assert.deepEqual(windowQueries('steam', ['steam://rungameid/620'], undefined, 'Portal 2'), ['Portal 2', 'steam']);
    assert.deepEqual(windowQueries('x', [], { name: 'Meta name' }, 'Payload name'), ['Meta name', 'x'], 'meta wins');
});

test('begin — no meta: the "BACK" tile is labelled with the launch name, not the raw app id', () => {
    const { session } = makeSession();
    session.begin('steam-game-620', 'steam', ['steam://rungameid/620'], undefined, 'Portal 2');
    assert.deepEqual(session.publicSession(), { appId: 'steam-game-620', name: 'Portal 2', cover: null });
    session.end();
    session.begin('retroarch-game', 'retroarch', []);
    assert.equal(session.publicSession().name, 'retroarch-game', 'no name at all: the app id, as before');
});

test('begin → end: the playtime is booked once on the session clock, the running game is pushed and cleared', () => {
    const { session, pushes, booked, advance } = makeSession();
    session.begin('heroic', 'heroic', [], { name: 'Game', cover: '/c.png' });
    assert.deepEqual(session.publicSession(), { appId: 'heroic', name: 'Game', cover: '/c.png' });
    advance(1234);
    const { closedAppId, summary } = session.end();
    assert.equal(closedAppId, 'heroic');
    assert.deepEqual(summary, { appId: 'heroic', sessionMs: 1234, name: 'Game', totalMs: 6234, todayMs: 42 });
    assert.deepEqual(booked, [{ id: 'heroic', ms: 1234 }]);
    assert.deepEqual(pushes.map((p) => p.payload), [{ appId: 'heroic', name: 'Game', cover: '/c.png' }, null]);
    assert.equal(session.publicSession(), null);
});

test('begin with a PID → the session is handed over (lib/launch/session-handoff.js); end removes it; no PID → not saved', () => {
    const calls = [];
    const handoff = { save: (rec) => calls.push(['save', rec]), clear: () => calls.push(['clear']) };
    const { session } = makeSession({ handoff });
    session.begin('heroic-game-x', 'heroic', ['--x'], { name: 'X' }, 'X', { pid: 4242 });
    session.end();
    session.begin('retroarch-game', 'retroarch', []); // the spawn without a PID: nothing to find again
    assert.deepEqual(calls, [
        ['save', { appId: 'heroic-game-x', pid: 4242, cmd: 'heroic', args: ['--x'], meta: { name: 'X' }, name: 'X', startedNs: null }],
        ['clear'],
    ]);
});

test('begin — a taken-over session: its length so far counts into the booked playtime, the original start stamp is kept', () => {
    const saved = [];
    const { session, booked, advance } = makeSession({ handoff: { save: (rec) => saved.push(rec), clear: () => {} } });
    session.begin('steam-game-570', 'steam', [], undefined, 'Dota 2', { pid: 7, elapsedMs: 60_000, startedNs: '123' });
    assert.equal(saved[0].startedNs, '123');
    advance(30_000);
    const { summary } = session.end();
    assert.deepEqual(booked, [{ id: 'steam-game-570', ms: 90_000 }]);
    assert.equal(summary.name, 'Dota 2', 'the summary toast of a taken-over session (the renderer has no launch name) carries it');
});

test('end without a session: nothing booked, no push, closedAppId null', () => {
    const { session, pushes, booked } = makeSession();
    assert.deepEqual(session.end(), { closedAppId: null, summary: null });
    assert.deepEqual(booked, []);
    assert.deepEqual(pushes, []);
});

test('end — a throwing booking callback does not break the summary (best effort)', () => {
    const { session } = makeSession({ recordUsageDuration: () => { throw new Error('x'); }, todayPlaytimeMs: () => { throw new Error('y'); } });
    session.begin('a', 'a', []);
    assert.deepEqual(session.end().summary, { appId: 'a', sessionMs: 0, name: 'a', totalMs: null, todayMs: null });
});

test('activate — tries the queries in order until one window activates; no session → ok: false', async () => {
    const tried = [];
    const { session } = makeSession({ activateWindow: async (q) => { tried.push(q); return q === 'org.x.App'; } });
    assert.deepEqual(await session.activate(), { ok: false, activated: false });
    session.begin('x', 'flatpak', ['run', 'org.x.App'], { name: 'X' });
    assert.deepEqual(await session.activate(), { ok: true, activated: true });
    assert.deepEqual(tried, ['X', 'org.x.App']);
});

test('activate({ strict }) — a game session only, by its name only, a caption match only', async () => {
    const tried = [];
    const { session } = makeSession({ activateWindow: async (q, opts) => { tried.push([q, opts]); return true; } });
    session.begin('pcsx2-game-x', 'flatpak', ['run', 'net.pcsx2.PCSX2'], undefined, 'Gran Turismo 4');
    assert.deepEqual(await session.activate({ strict: true }), { ok: true, activated: true });
    assert.deepEqual(tried, [['Gran Turismo 4', { captionOnly: true }]], 'not the app id: the emulator\'s main window matches it too');
    session.end();

    tried.length = 0;
    session.begin('steam', 'steam', ['-gamepadui'], { name: 'Steam' });
    assert.deepEqual(await session.activate({ strict: true }), { ok: true, activated: false });
    assert.deepEqual(tried, [], 'a client session ("Steam" is in its other windows\' captions too): no attempt');
    session.end();

    session.begin('retroarch-game', 'retroarch', []);
    assert.deepEqual(await session.activate({ strict: true }), { ok: true, activated: false });
    assert.deepEqual(tried, [], 'no name: no attempt');
});
