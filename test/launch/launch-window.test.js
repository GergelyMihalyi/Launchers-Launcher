'use strict';

// lib/launch/launch-window.js — hiding the launcher window during a launch and covering the desktop on the way back. The blur flows
// through the whole state machine are in launch-controller.test.js; here the part on its own.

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

function makeControl() {
    const win = fakeWindow();
    let hidden = 0;
    const ctl = createLaunchWindowControl({
        getWindow: () => win, onLauncherHidden: () => { hidden++; }, timings: TIMINGS, now: () => performance.now(),
    });
    return { ctl, win, hiddenCount: () => hidden };
}

test('the fallback timer hides the window even without a blur', async () => {
    const { ctl, win, hiddenCount } = makeControl();
    ctl.scheduleLauncherHide();
    await delay(TIMINGS.hideFallbackMs + 20);
    assert.deepEqual(win.calls, ['hide']);
    assert.equal(hiddenCount(), 1);
    assert.equal(win.listenerCount('blur'), 0);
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
