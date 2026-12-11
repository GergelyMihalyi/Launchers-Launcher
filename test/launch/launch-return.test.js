'use strict';

// lib/launch/launch-return.js — bringing the launcher back when a launch is over. The flows through the whole state machine (close /
// error / watchdog / cancel) are in launch-controller.test.js; here the part on its own.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLaunchReturn } = require('../../lib/launch/launch-return.js');

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const TIMINGS = { bringToFrontMs: 40, bringToFrontAfterAppMs: 5 };

function makeReturn({ yielded = false, destroyed = false, onSessionReturned = undefined } = {}) {
    const calls = [];
    const win = {
        isDestroyed: () => destroyed,
        show: () => calls.push('show'),
        setFullScreen: (v) => calls.push(`setFullScreen:${v}`),
        focus: () => calls.push('focus'),
    };
    const back = createLaunchReturn({
        getWindow: () => win,
        sendToRenderer: (ch, payload) => calls.push(payload === undefined ? ch : `${ch}:${JSON.stringify(payload)}`),
        windowControl: /** @type {any} */ ({
            coverDesktopWithLauncher: () => calls.push('cover'),
            cancelLauncherHide: () => calls.push('cancelHide'),
            hasYielded: () => yielded,
        }),
        externalWatch: { clear: () => calls.push('clearWatch') },
        session: { end: () => ({ closedAppId: 'pcsx2', summary: { appId: 'pcsx2', sessionMs: 1 } }) },
        onLaunchSequenceEnd: () => calls.push('sequenceEnd'),
        ensureFront: () => calls.push('ensureFront'),
        invalidateRecent: (appId) => calls.push(`invalidate:${appId}`),
        launchersPayload: () => 'P',
        onLauncherShown: () => calls.push('shown'),
        onSessionReturned,
        timings: TIMINGS,
    });
    return { back, calls };
}

test('bringToFront — the session closed, the window shown + focused, then the renderer refreshed, in this order', () => {
    const { back, calls } = makeReturn();
    back.bringToFront();
    assert.deepEqual(calls, [
        'cancelHide', 'clearWatch', 'sequenceEnd', 'show', 'setFullScreen:true', 'focus', 'ensureFront',
        'app-closed:{"appId":"pcsx2","sessionMs":1}', 'invalidate:pcsx2', 'running-changed:"P"', 'shown',
    ]);
});

test('bringToFront — the closed session\'s app id goes to `onSessionReturned` last (its launcher may be closed after it)', () => {
    const returned = [];
    const { back, calls } = makeReturn({ onSessionReturned: (appId) => { returned.push(appId); calls.push('returned'); } });
    back.bringToFront();
    assert.deepEqual(returned, ['pcsx2']);
    assert.equal(calls[calls.length - 1], 'returned');
});

test('bringToFront — a destroyed window: nothing happens', () => {
    const { back, calls } = makeReturn({ destroyed: true });
    back.bringToFront();
    assert.deepEqual(calls, []);
});

test('scheduleBringToFront — "returning" + cover at once, ONE return for two schedules (the timer is overridden)', async () => {
    const { back, calls } = makeReturn();
    back.scheduleBringToFront(5);
    back.scheduleBringToFront(10);
    assert.deepEqual(calls, ['launcher-returning', 'cover', 'launcher-returning', 'cover']);
    await delay(30);
    assert.equal(calls.filter((c) => c === 'show').length, 1);
});

test('scheduleBringToFront — default delay: short after the app took the screen, long before it or for a hand-over launch', async () => {
    const yielded = makeReturn({ yielded: true });
    yielded.back.scheduleBringToFront();
    const early = makeReturn();
    early.back.scheduleBringToFront();
    const handOver = makeReturn({ yielded: true });
    handOver.back.setHandsOver(true);
    handOver.back.scheduleBringToFront();
    await delay(20);
    assert.ok(yielded.calls.includes('show'), 'after the app: the short delay');
    assert.ok(!early.calls.includes('show'), 'before the app took the screen: the long delay');
    assert.ok(!handOver.calls.includes('show'), 'a hand-over launch: the long delay');
    await delay(40);
    assert.ok(early.calls.includes('show') && handOver.calls.includes('show'));
});
