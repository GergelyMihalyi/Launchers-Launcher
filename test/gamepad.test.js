'use strict';

// The poll loop (renderer/gamepad.js): the idle throttle, and the parked input while a game holds the screen (renderer/state.js
// `gameHoldsScreen`); the launch watchdog waiting meanwhile: test/launching.test.js. The pad reading (aggregatePad, the left stick
// as D-pad): test/controller/controller-read.test.js, the PS combos: test/controller/ps-combo.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('./helpers/renderer-env.js');
const { shouldThrottlePoll } = requireRenderer('gamepad.js');

test('shouldThrottlePoll — throttle after 2 s of idleness, fresh input / hidden window does not', () => {
    const now = 100000;
    // Fresh input (< 2 s) → no throttle.
    assert.equal(shouldThrottlePoll(false, now - 500, now, 2000), false);
    // Input older than 2 s, visible window → throttle.
    assert.equal(shouldThrottlePoll(false, now - 3000, now, 2000), true);
    // Hidden window (a game is running) → never throttle (the browser stops rAF).
    assert.equal(shouldThrottlePoll(true, now - 3000, now, 2000), false);
    // Exactly at the threshold → not yet.
    assert.equal(shouldThrottlePoll(false, now - 2000, now, 2000), false);
});

// --- A game holds the screen: the launcher waits BEHIND it, still visible (lib/launch/launch-window.js) ---

const state = requireRenderer('state.js');
const { pollGamepad, RELEASE_WAIT_MS } = requireRenderer('gamepad.js');
const { BTN } = requireRenderer('controller/controller-edge.js');
const { withScreen } = require('./helpers/game-screen.js');

test('gameHoldsScreen — only with a launch / a running game, and the window hidden or unfocused', (t) => {
    const screen = withScreen(t, { focused: false });
    assert.equal(state.gameHoldsScreen(), false, 'no game: an unfocused launcher is just an unfocused launcher');
    state.setIsLaunching(true);
    assert.equal(state.gameHoldsScreen(), true, 'launching + unfocused = stepped behind the game');
    screen.focused = true;
    assert.equal(state.gameHoldsScreen(), false, 'focused: the loading screen is in front (hold ○ = cancel works)');
    state.setIsLaunching(false);
    state.setActiveSessionInfo({ appId: 'x', name: 'X' });
    globalThis.document.hidden = true;
    assert.equal(state.gameHoldsScreen(), true, 'a running game + a hidden window');
});

test('pollGamepad — parks while a game holds the screen: no pad read, animations paused; unparks on the focus', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const screen = withScreen(t, { focused: false });
    const savedGetGamepads = globalThis.navigator.getGamepads;
    let reads = 0;
    globalThis.navigator.getGamepads = () => { reads++; return []; };
    t.after(() => { globalThis.navigator.getGamepads = savedGetGamepads; });
    state.setIsLaunching(true);

    pollGamepad();
    assert.equal(reads, 0, 'the game\'s presses are not read (a held ○ would cancel = stop the game)');
    assert.ok(screen.classes.has('behind-game'));
    t.mock.timers.tick(250);
    assert.equal(reads, 0, 'still parked on the slow tick');

    screen.focused = true; // the game's window went, the launcher has the focus
    t.mock.timers.tick(250);
    assert.ok(reads > 0, 'reads the pads again');
    assert.ok(!screen.classes.has('behind-game'));
});

// --- Back from the game: a button still held must not be a fresh press for any handler ---

function padWith(pressed) {
    const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 }));
    return { index: 0, id: 'Sony DualSense (054c:0ce6)', connected: true, buttons, axes: [0, 0, 0, 0] };
}

function withPadsAndHome(t) {
    const io = { pad: padWith([]), inputs: [], clock: 1000 };
    const savedGet = globalThis.navigator.getGamepads;
    globalThis.navigator.getGamepads = () => [io.pad];
    t.mock.method(performance, 'now', () => io.clock);
    state.setHomeView({ ...state.homeView, overlays: [], onSessionChanged() {}, onBack() {}, handleInput: (gp) => io.inputs.push(gp.buttons[BTN.cross].pressed) });
    // The startup splash is gone (the stub DOM has every id): its own release gate opens on a first, empty poll.
    const doc = globalThis.document;
    const savedById = doc.getElementById;
    doc.getElementById = (id) => (id === 'bootSplash' ? null : savedById.call(doc, id));
    pollGamepad();
    io.inputs.length = 0;
    t.after(() => { globalThis.navigator.getGamepads = savedGet; doc.getElementById = savedById; });
    return io;
}

test('pollGamepad — back from the game with ✕ still held: no handler sees it until every button is released', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const screen = withScreen(t, { focused: false });
    const io = withPadsAndHome(t);
    state.setActiveSessionInfo({ appId: 'g', name: 'G' }); // a running game, the home screen behind it (no launch in progress)
    pollGamepad(); // parked
    screen.focused = true; // the game's window went — the user's ✕ (the in-game "quit? yes") is still down
    io.pad = padWith([BTN.cross]);
    pollGamepad();
    io.clock += 500;
    pollGamepad();
    assert.deepEqual(io.inputs, [], 'held from the game: not dispatched (an overlay\'s own edge state would take it as a press)');
    io.pad = padWith([]);
    pollGamepad();
    assert.deepEqual(io.inputs, [false], 'released: the input flows again');
});

test('pollGamepad — a stuck button does not lock the UI: after the cap the input flows, the held state as the start', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const screen = withScreen(t, { focused: false });
    const io = withPadsAndHome(t);
    state.setActiveSessionInfo({ appId: 'g', name: 'G' });
    pollGamepad();
    screen.focused = true;
    io.pad = padWith([BTN.cross]);
    pollGamepad();
    assert.deepEqual(io.inputs, []);
    io.clock += RELEASE_WAIT_MS;
    pollGamepad();
    assert.deepEqual(io.inputs, [true]);
    assert.equal(state.buttonStates.cross, true, 'the home edge is synced: the held ✕ is not a fresh press');
});
