'use strict';

// lib/launch/launch-window.js — the launcher window stepping behind the launched app (or hiding) and covering the desktop on the way
// back. The blur flows through the whole state machine are in launch-controller.test.js; here the part on its own.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createLaunchWindowControl } = require('../../lib/launch/launch-window.js');

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const TIMINGS = { hideMinMs: 10, hideFallbackMs: 60 };

function fakeWindow() {
    const win = new EventEmitter();
    win.calls = [];
    win._visible = true;
    win._focused = true;
    win.show = () => { win._visible = true; win.calls.push('show'); };
    win.showInactive = () => { win._visible = true; win.calls.push('showInactive'); };
    win.hide = () => { win._visible = false; win.calls.push('hide'); };
    win.setFullScreen = (v) => win.calls.push(`setFullScreen:${v}`);
    win.isDestroyed = () => false;
    win.isFocused = () => win._focused;
    win.isVisible = () => win._visible;
    return win;
}

function makeControl(timings = TIMINGS) {
    const win = fakeWindow();
    let hidden = 0;
    let behind = 0;
    const ctl = createLaunchWindowControl({
        getWindow: () => win, onLauncherHidden: () => { hidden++; }, onSteppedBehind: () => { behind++; },
        timings, now: () => performance.now(),
    });
    return { ctl, win, hiddenCount: () => hidden, behindCount: () => behind };
}

test('a blur after hideMinMs steps behind the app: stays mapped, the listener + the fallback are gone', async () => {
    const { ctl, win, hiddenCount, behindCount } = makeControl();
    ctl.scheduleLauncherHide();
    assert.equal(ctl.hasYielded(), false);
    await delay(TIMINGS.hideMinMs + 5);
    win._focused = false;
    win.emit('blur');
    assert.deepEqual(win.calls, [], 'no hide(): the desktop must not show when the app window goes');
    assert.equal(hiddenCount(), 1);
    assert.equal(behindCount(), 1);
    assert.equal(ctl.hasYielded(), true);
    assert.equal(win.listenerCount('blur'), 0);
    await delay(TIMINGS.hideFallbackMs + 20);
    assert.deepEqual(win.calls, [], 'the fallback timer was cancelled');
});

test('an early blur with the focus kept (a passing OSD) does not step back; a new launch resets hasYielded', async () => {
    const { ctl, win, behindCount } = makeControl({ hideMinMs: 10, hideFallbackMs: 1000 }); // the fallback stays out of the way
    ctl.scheduleLauncherHide();
    win.emit('blur'); // before hideMinMs, the window still focused
    await delay(TIMINGS.hideMinMs + 80); // the early-blur timer has run (≈ hideMinMs + 50 ms)
    assert.equal(behindCount(), 0);
    assert.deepEqual(win.calls, []);
    assert.equal(ctl.hasYielded(), false);
    ctl.stepBehindApp();
    assert.equal(ctl.hasYielded(), true);
    ctl.scheduleLauncherHide();
    assert.equal(ctl.hasYielded(), false);
    ctl.cancelLauncherHide();
});

test('the fallback timer hides the window even without a blur (it may still be in front of the app)', async () => {
    const { ctl, win, hiddenCount } = makeControl();
    ctl.scheduleLauncherHide();
    await delay(TIMINGS.hideFallbackMs + 20);
    assert.deepEqual(win.calls, ['hide']);
    assert.equal(hiddenCount(), 1);
    assert.equal(ctl.hasYielded(), false, 'no blur: nothing visibly took the screen — a later exit may still be a wrapper\'s');
    assert.equal(win.listenerCount('blur'), 0);
});

test('hideLauncherNow ("back to the game" without window activation) — the game holds the screen: hasYielded', () => {
    const { ctl, win } = makeControl();
    ctl.hideLauncherNow();
    assert.deepEqual(win.calls, ['hide']);
    assert.equal(ctl.hasYielded(), true);
});

test('cancelLauncherHide removes the blur listener and the timers', async () => {
    const { ctl, win } = makeControl();
    ctl.scheduleLauncherHide();
    assert.equal(win.listenerCount('blur'), 1);
    ctl.cancelLauncherHide();
    assert.equal(win.listenerCount('blur'), 0);
    await delay(TIMINGS.hideFallbackMs + 20);
    assert.deepEqual(win.calls, []);
});

test('coverDesktopWithLauncher — a hidden window comes back without the focus, a visible one is left alone', () => {
    const { ctl, win } = makeControl();
    ctl.coverDesktopWithLauncher();
    assert.deepEqual(win.calls, []);
    win._visible = false;
    ctl.coverDesktopWithLauncher();
    assert.deepEqual(win.calls, ['showInactive', 'setFullScreen:true']);
});
