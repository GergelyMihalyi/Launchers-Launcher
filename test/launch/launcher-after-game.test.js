'use strict';

// lib/launch/launcher-after-game.js — closing the launcher a game was played through (RecompLauncher) once the game is over, unless the
// player keeps it open; a new launch cancels it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLauncherAfterGame } = require('../../lib/launch/launcher-after-game.js');
const { LAUNCHER_AFTER_GAME_CLOSE_MS } = require('../../lib/timings.js');

const RECOMP = { id: 'recomplauncher', name: 'RecompLauncher', cmd: '/home/u/AppImages/RecompLauncher.AppImage', args: [] };

/** Fake timers (one pending callback), a fake running state, the closes and the log. */
function setup({ stayOpen = false, keep = '', running = true, launchers = [RECOMP], runningCheck = null } = {}) {
    let pending = null;
    const closed = [];
    const lines = [];
    const keepCalls = [];
    const afterGame = createLauncherAfterGame({
        findLauncher: (id) => launchers.find((l) => l.id === id),
        isLauncherRunning: runningCheck || (async () => ({ running })),
        closeLauncher: async (l) => { closed.push(l.id); return true; },
        stayOpen: () => stayOpen,
        keepReason: (id, gameId) => { keepCalls.push([id, gameId]); return keep; },
        log: (m) => lines.push(m),
        setTimer: (fn, ms) => { pending = { fn, ms }; return pending; },
        clearTimer: (t) => { if (pending === t) pending = null; },
    });
    const fire = async () => {
        const p = pending;
        pending = null;
        if (p) p.fn();
        await new Promise((r) => setImmediate(r));
    };
    return { afterGame, closed, lines, keepCalls, fire, pending: () => pending };
}

test('a RecompLauncher game ended → closed after the delay, with the game id asked for a reason to keep it', async () => {
    const s = setup();
    s.afterGame.gameEnded('recomplauncher-game-heylisten');
    assert.equal(s.pending().ms, LAUNCHER_AFTER_GAME_CLOSE_MS);
    assert.deepEqual(s.closed, [], 'not at once: it books the playtime + copies the save first');
    await s.fire();
    assert.deepEqual(s.keepCalls, [['recomplauncher', 'heylisten']]);
    assert.deepEqual(s.closed, ['recomplauncher']);
    assert.match(s.lines.join('\n'), /Closing RecompLauncher after the game/);
});

test('kept open by the player (the launcher menu\'s switch) → no timer at all', () => {
    const s = setup({ stayOpen: true });
    s.afterGame.gameEnded('recomplauncher-game-heylisten');
    assert.equal(s.pending(), null);
});

test('a launcher that does not outlive its game, a non-game app id, no session → nothing', () => {
    const s = setup();
    for (const appId of ['heroic-game-abc', 'pcsx2-game-x', 'recomplauncher', 'retroarch-game', null]) {
        s.afterGame.gameEnded(appId);
        assert.equal(s.pending(), null, String(appId));
    }
});

test('a new launch before the delay is over (cancel) → not closed', async () => {
    const s = setup();
    s.afterGame.gameEnded('recomplauncher-game-heylisten');
    s.afterGame.cancel();
    assert.equal(s.pending(), null);
    await s.fire();
    assert.deepEqual(s.closed, []);
});

test('a launch while the running-check is out → not closed (the new game may be going through it)', async () => {
    let answer;
    const s = setup({ runningCheck: () => new Promise((r) => { answer = r; }) });
    s.afterGame.gameEnded('recomplauncher-game-heylisten');
    await s.fire();
    s.afterGame.cancel();
    answer({ running: true });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(s.closed, []);
});

test('the descriptor\'s reason to keep it (its setup page, a game of it running) → stays open, logged', async () => {
    const s = setup({ keep: 'playing' });
    s.afterGame.gameEnded('recomplauncher-game-totk-pc-recomp');
    await s.fire();
    assert.deepEqual(s.closed, []);
    assert.match(s.lines.join('\n'), /RecompLauncher stays open after the game: playing/);
});

test('no longer running (it closed itself) / not added → nothing to close', async () => {
    const gone = setup({ running: false });
    gone.afterGame.gameEnded('recomplauncher-game-heylisten');
    await gone.fire();
    assert.deepEqual(gone.closed, []);
    const removed = setup({ launchers: [] });
    removed.afterGame.gameEnded('recomplauncher-game-heylisten');
    await removed.fire();
    assert.deepEqual(removed.closed, []);
});

test('a throwing pref read / running-check never throws out: no close, the failure logged', async () => {
    const lines = [];
    let pending = null;
    const afterGame = createLauncherAfterGame({
        findLauncher: () => RECOMP,
        isLauncherRunning: async () => { throw new Error('boom'); },
        closeLauncher: async () => assert.fail('must not close'),
        stayOpen: () => false,
        keepReason: () => '',
        log: (m) => lines.push(m),
        setTimer: (fn) => { pending = fn; return 1; },
        clearTimer: () => {},
    });
    afterGame.gameEnded('recomplauncher-game-heylisten');
    pending();
    await new Promise((r) => setImmediate(r));
    assert.match(lines.join('\n'), /after the game failed: boom/);
    const throwingPref = createLauncherAfterGame({
        findLauncher: () => RECOMP, isLauncherRunning: async () => ({ running: true }), closeLauncher: async () => true,
        stayOpen: () => { throw new Error('config'); }, keepReason: () => '', log: () => {},
        setTimer: () => assert.fail('no timer'), clearTimer: () => {},
    });
    assert.doesNotThrow(() => throwingPref.gameEnded('recomplauncher-game-heylisten'));
});
