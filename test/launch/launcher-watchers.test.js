'use strict';

// lib/launch/launcher-watchers.js — the background watchers that run only while the launcher window is in front.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLauncherWatchers } = require('../../lib/launch/launcher-watchers.js');

function setup({ safe = false, forceCloseCombo = false } = {}) {
    const calls = [];
    const part = (name) => ({ start: () => calls.push(`${name}.start`), stop: () => calls.push(`${name}.stop`) });
    const watchers = createLauncherWatchers({
        runningPoll: part('poll'),
        launcherInstall: { refreshIfStale: () => calls.push('install.recheck') },
        evdevPads: part('evdev'),
        prefs: { getForceCloseCombo: () => forceCloseCombo },
        safe,
    });
    return { watchers, calls };
}

test('shown: the poller, the install recheck and the evdev watcher start', () => {
    const { watchers, calls } = setup();
    watchers.onShown();
    assert.deepEqual(calls, ['poll.start', 'install.recheck', 'evdev.start']);
});

test('safe mode: the evdev watcher never starts', () => {
    const { watchers, calls } = setup({ safe: true });
    watchers.onShown();
    assert.deepEqual(calls, ['poll.start', 'install.recheck']);
});

test('hidden: the poller stops; the evdev watcher stops without the PS + Select force close, runs (started if need be) with it', () => {
    const off = setup();
    off.watchers.onHidden();
    assert.deepEqual(off.calls, ['poll.stop', 'evdev.stop']);
    const on = setup({ forceCloseCombo: true });
    on.watchers.onHidden(); // a session taken over at startup: hidden with no shown before it
    assert.deepEqual(on.calls, ['poll.stop', 'evdev.start']);
    const safe = setup({ forceCloseCombo: true, safe: true });
    safe.watchers.onHidden();
    assert.deepEqual(safe.calls, ['poll.stop']);
});

test('a missing dependency throws at construction', () => {
    assert.throws(() => createLauncherWatchers(/** @type {any} */ ({ runningPoll: {} })), /createLauncherWatchers/);
});
