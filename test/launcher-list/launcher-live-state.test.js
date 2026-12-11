'use strict';

// lib/launcher-list/launcher-live-state.js — the launcher tiles' "● RUNNING" + "Not installed" + usage payload.
// The parts themselves: test/launch/running-poll.test.js, launcher-install-state.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeLog } = require('../helpers/ipc.js');
const { createLauncherLiveState } = require('../../lib/launcher-list/launcher-live-state.js');

// Launchers without `cmd`: nothing to probe, so building the payload starts no install check (no host command in a test).
const LAUNCHERS = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];

function setup() {
    const sent = [];
    const decorated = [];
    const live = createLauncherLiveState({
        launcherState: /** @type {any} */ ({ list: () => LAUNCHERS, raw: () => LAUNCHERS }),
        usage: { decorateLaunchers: (list, runningIds) => { decorated.push(runningIds); return list.map((l) => ({ ...l, used: true })); } },
        log: fakeLog(), sendToRenderer: (ch, payload) => sent.push([ch, payload]),
    });
    return { live, sent, decorated };
}

test('launchersWithUsage — the active launchers through the usage decoration, with the running ids of the poll', () => {
    const { live, decorated } = setup();
    assert.deepEqual(live.launchersWithUsage(), [{ id: 'a', name: 'A', used: true }, { id: 'b', name: 'B', used: true }]);
    assert.deepEqual(decorated, [live.runningPoll.getRunningIds()]);
});

test('pushLauncherState — sends the same payload on `running-changed`', () => {
    const { live, sent } = setup();
    live.pushLauncherState();
    assert.deepEqual(sent, [['running-changed', live.launchersWithUsage()]]);
    assert.equal(typeof live.launcherInstall.refreshIfStale, 'function');
});

test('createLauncherLiveState — a missing dep throws at construction', () => {
    assert.throws(() => createLauncherLiveState(/** @type {any} */ ({ log: fakeLog() })), /missing deps: launcherState/);
});
