'use strict';

// lib/launch/launch-services.js — main.js section 5's launch state machine with its host adapters, in one call.
// The state machine itself: launch-controller.test.js; do-not-disturb: do-not-disturb.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('../helpers/fs.js');
const { fakeLog } = require('../helpers/ipc.js');
const { createLaunchServices } = require('../../lib/launch/launch-services.js');

function deps(over = {}) {
    return {
        getWindow: () => null, log: fakeLog(), sendToRenderer: () => {},
        prefs: { getDoNotDisturb: () => false, getLauncherStayOpen: () => ({}) }, isLauncherRunning: async () => ({ running: false, pid: null }),
        usage: {}, recentCovers: {}, emulatorSources: {}, recentGamesMerge: {}, launcherInstall: { recheckTarget: () => {} },
        launchersPayload: () => [], getLaunchers: () => [], foregroundGuard: { schedule: () => {}, raise: () => {} },
        scheduleReturnWarmup: () => {}, windowReveal: { revealAfterOutputs: async () => {} },
        hooks: { onLauncherShown: () => {}, onLauncherHidden: () => {}, onLaunchSequenceStart: () => {}, onLaunchSequenceEnd: () => {} },
        ...over,
    };
}

test('createLaunchServices — the launch controller\'s API + the do-not-disturb main stops at shutdown', () => {
    const services = createLaunchServices(/** @type {any} */ (deps()));
    for (const name of ['spawnGame', 'switchToRunning', 'cancelLaunch', 'forceCloseSession', 'getActiveSession', 'resumeActiveSession',
        'takeOverRunningSession']) {
        assert.equal(typeof services[name], 'function', name);
    }
    assert.equal(typeof services.doNotDisturb.stop, 'function');
    assert.equal(services.getActiveSession(), null);
});

test('createLaunchServices — a missing dep (main\'s hooks too) throws at construction', () => {
    assert.throws(() => createLaunchServices(/** @type {any} */ (deps({ hooks: undefined }))), /missing deps: hooks/);
    assert.throws(() => createLaunchServices(/** @type {any} */ (deps({ prefs: undefined }))), /missing deps: prefs/);
    assert.throws(() => createLaunchServices(/** @type {any} */ (deps({ windowReveal: undefined }))), /missing deps: windowReveal/);
    assert.throws(() => createLaunchServices(/** @type {any} */ (deps({ isLauncherRunning: undefined }))), /missing deps: isLauncherRunning/);
});

test('takeOverRunningSession — the handoff record in $XDG_RUNTIME_DIR/launchers-launcher: none → false; a gone process → false, removed', () => {
    process.env.XDG_RUNTIME_DIR = tmpDir('gl-services-run-');
    const services = createLaunchServices(/** @type {any} */ (deps()));
    assert.equal(services.takeOverRunningSession(), false);
    const file = path.join(process.env.XDG_RUNTIME_DIR, 'launchers-launcher', 'active-session.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
        version: 1, appId: 'x', pid: 2 ** 22 + 1, starttime: '1', cmd: 'x', args: [], meta: null, name: null, startedNs: '1',
    }));
    assert.equal(services.takeOverRunningSession(), false);
    assert.equal(fs.existsSync(file), false);
    assert.equal(services.getActiveSession(), null);
});

test('forgetSession (a user quit) — the handoff record of a still-running app is dropped: the next run does not take it over', () => {
    const { procStartTime } = require('../../lib/proc/proc-stat.js');
    process.env.XDG_RUNTIME_DIR = tmpDir('gl-services-run-');
    const file = path.join(process.env.XDG_RUNTIME_DIR, 'launchers-launcher', 'active-session.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const record = JSON.stringify({
        version: 1, appId: 'steam', pid: process.pid, starttime: procStartTime(process.pid), cmd: 'steam', args: [], meta: null, name: null,
        startedNs: '1',
    });
    fs.writeFileSync(file, record);
    const quitting = createLaunchServices(/** @type {any} */ (deps()));
    quitting.forgetSession();
    assert.equal(fs.existsSync(file), false);
    assert.equal(createLaunchServices(/** @type {any} */ (deps())).takeOverRunningSession(), false);
    fs.writeFileSync(file, record); // control: the same live record (a crash / watcher restart) is found — and would be taken over
    const { createSessionHandoff } = require('../../lib/launch/session-handoff.js');
    assert.equal(createSessionHandoff({ dir: path.dirname(file), log: () => {} }).findLive().appId, 'steam');
});
