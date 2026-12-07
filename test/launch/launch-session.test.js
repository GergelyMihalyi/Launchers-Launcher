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

test('begin → end: the playtime is booked once on the session clock, the running game is pushed and cleared', () => {
    const { session, pushes, booked, advance } = makeSession();
    session.begin('heroic', 'heroic', [], { name: 'Game', cover: '/c.png' });
    assert.deepEqual(session.publicSession(), { appId: 'heroic', name: 'Game', cover: '/c.png' });
    advance(1234);
    const { closedAppId, summary } = session.end();
    assert.equal(closedAppId, 'heroic');
    assert.deepEqual(summary, { appId: 'heroic', sessionMs: 1234, totalMs: 6234, todayMs: 42 });
    assert.deepEqual(booked, [{ id: 'heroic', ms: 1234 }]);
    assert.deepEqual(pushes.map((p) => p.payload), [{ appId: 'heroic', name: 'Game', cover: '/c.png' }, null]);
    assert.equal(session.publicSession(), null);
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
    assert.deepEqual(session.end().summary, { appId: 'a', sessionMs: 0, totalMs: null, todayMs: null });
});

test('activate — tries the queries in order until one window activates; no session → ok: false', async () => {
    const tried = [];
    const { session } = makeSession({ activateWindow: async (q) => { tried.push(q); return q === 'org.x.App'; } });
    assert.deepEqual(await session.activate(), { ok: false, activated: false });
    session.begin('x', 'flatpak', ['run', 'org.x.App'], { name: 'X' });
    assert.deepEqual(await session.activate(), { ok: true, activated: true });
    assert.deepEqual(tried, ['X', 'org.x.App']);
});
