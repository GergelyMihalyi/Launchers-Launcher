'use strict';

// The launch state machine's watchdog (renderer/launching.js): it waits while the game holds the screen, and the launcher back in
// front of a running game (onLauncherRefocus) first tries to put the game back, then releases to the home screen.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('./helpers/renderer-env.js');
const { withScreen } = require('./helpers/game-screen.js');

const state = requireRenderer('state.js');
const { armLaunchWatchdog, endLaunching, onLauncherRefocus, REFOCUS_RELEASE_MS } = requireRenderer('launching.js');
const overlays = requireRenderer('overlays.js');

const flush = () => new Promise((r) => setImmediate(r));

// `window.launcher` with a `resumeActiveSession` spy; the stub back after the test.
function withResume(t, answer) {
    const calls = [];
    const saved = globalThis.launcher;
    globalThis.launcher = stubLauncher({ resumeActiveSession: async (opts) => { calls.push(opts); return answer(calls.length); } });
    t.after(() => { globalThis.launcher = saved; });
    return calls;
}

test('launch watchdog — waits while the game holds the screen, releases once the launcher is in front', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const screen = withScreen(t, { focused: false });
    state.setIsLaunching(true);
    armLaunchWatchdog();
    t.mock.timers.tick(45000);
    assert.equal(state.isLaunching, true, 'behind a running game: not a stuck launch');
    screen.focused = true;
    t.mock.timers.tick(45000);
    assert.equal(state.isLaunching, false);
    endLaunching();
});

test('launch watchdog — the launcher back in front of a still running game (closed to the tray): home after the short grace, not 45 s', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const screen = withScreen(t, { focused: false });
    state.setIsLaunching(true);
    state.setActiveSessionInfo({ appId: 'heroic', name: 'Heroic' });
    overlays.showLoadingReturning(); // the launcher stepped behind the app
    t.after(() => overlays.hideLoading());
    armLaunchWatchdog();
    t.mock.timers.tick(10000);

    screen.focused = true; // the client's window went to the tray, its process lives on — no app-closed
    onLauncherRefocus();
    t.mock.timers.tick(REFOCUS_RELEASE_MS - 1);
    assert.equal(state.isLaunching, true, 'a grace first: a game recreating its window takes the focus back meanwhile');
    t.mock.timers.tick(1);
    await flush(); // the reclaim attempt (the stub: no window) answers
    assert.equal(state.isLaunching, false, 'released to the home screen ("back to it" tile)');
    assert.equal(overlays.loadingReturning, false, 'the loading screen is gone');
});

test('onLauncherRefocus — the game took the focus back within the grace (a recreated window): keeps waiting', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const screen = withScreen(t, { focused: true });
    state.setIsLaunching(true);
    state.setActiveSessionInfo({ appId: 'g', name: 'G' });
    overlays.showLoadingReturning();
    t.after(() => { overlays.hideLoading(); endLaunching(); });
    onLauncherRefocus();
    screen.focused = false;
    t.mock.timers.tick(REFOCUS_RELEASE_MS);
    assert.equal(state.isLaunching, true);
});

test('onLauncherRefocus — no effect while the game is still STARTING (no "returning" yet) or without a running game', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    withScreen(t, { focused: true });
    state.setIsLaunching(true);
    t.after(() => endLaunching());
    onLauncherRefocus(); // no session, no "returning"
    t.mock.timers.tick(REFOCUS_RELEASE_MS);
    assert.equal(state.isLaunching, true, 'the STARTING screen keeps its cancel; only the 45 s watchdog applies');
});

test('launch watchdog — the launcher in front of a running game: ONE strict attempt to put the game back first (a window opened below)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    withScreen(t, { focused: true });
    const calls = withResume(t, () => ({ ok: true, activated: true, hidden: false }));
    state.setIsLaunching(true);
    state.setActiveSessionInfo({ appId: 'pcsx2-game-x', name: 'Gran Turismo' });
    overlays.showLoadingReturning();
    t.after(() => { overlays.hideLoading(); endLaunching(); });

    onLauncherRefocus();
    t.mock.timers.tick(REFOCUS_RELEASE_MS);
    await flush();
    assert.deepEqual(calls, [{ strict: true }], 'only the game\'s own window, by its name — never hides');
    assert.equal(state.isLaunching, true, 'the game is back in front: keep waiting');

    // "Activated", but the launcher kept the focus (the game did not come forward): no second attempt, no loop — home.
    t.mock.timers.tick(REFOCUS_RELEASE_MS);
    await flush();
    assert.equal(calls.length, 1);
    assert.equal(state.isLaunching, false);
});

test('launch watchdog — the reclaimed game took the screen: a later return to the front may try again', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const screen = withScreen(t, { focused: true });
    const calls = withResume(t, () => ({ ok: true, activated: true, hidden: false }));
    state.setIsLaunching(true);
    state.setActiveSessionInfo({ appId: 'pcsx2-game-x', name: 'Gran Turismo' });
    overlays.showLoadingReturning();
    t.after(() => { overlays.hideLoading(); endLaunching(); });

    onLauncherRefocus();
    t.mock.timers.tick(REFOCUS_RELEASE_MS);
    await flush();
    screen.focused = false; // the game's window is in front again
    t.mock.timers.tick(REFOCUS_RELEASE_MS);
    screen.focused = true; // … and recreated its window once more
    onLauncherRefocus();
    t.mock.timers.tick(REFOCUS_RELEASE_MS);
    await flush();
    assert.equal(calls.length, 2);
    assert.equal(state.isLaunching, true);
});
