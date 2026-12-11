'use strict';

// lib/startup/app-exit.js — the stop steps of every exit + the relaunch by the watcher's exit-code convention, and the watcher's side
// of that convention (bin/launchers-launcher-watcher.sh).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { RELAUNCH_EXIT_CODE, SUPERVISED_ENV, relaunchApp, createAppExit } = require('../../lib/startup/app-exit.js');

const root = path.join(__dirname, '..', '..');

function fakeApp() {
    const calls = [];
    return { calls, relaunch: () => calls.push('relaunch'), exit: (code) => calls.push(`exit ${code}`) };
}

test('relaunchApp — under the watcher only the relaunch exit code (the watcher starts the next run as its own child)', () => {
    const app = fakeApp();
    relaunchApp(app, { [SUPERVISED_ENV]: '1' });
    assert.deepEqual(app.calls, [`exit ${RELAUNCH_EXIT_CODE}`]);
});

test('relaunchApp — without the watcher Electron relaunches itself and exits clean', () => {
    const app = fakeApp();
    relaunchApp(app, {});
    assert.deepEqual(app.calls, ['relaunch', 'exit 0']);
});

test('createAppExit — relaunch logs the reason, runs every stop step even after a throwing one, then relaunches', () => {
    const app = fakeApp();
    const lines = [];
    const log = Object.assign((m) => lines.push(m), { error: (m) => lines.push(`ERROR ${m}`) });
    const ran = [];
    const { relaunch } = createAppExit({
        app, log, env: {},
        stopSteps: [() => ran.push('a'), () => { throw new Error('boom'); }, () => ran.push('c')],
    });
    relaunch('update applied');
    assert.deepEqual(ran, ['a', 'c']);
    assert.equal(lines[0], 'update applied');
    assert.match(lines[1], /^ERROR \[exit\] a stop step failed: Error: boom/);
    assert.deepEqual(app.calls, ['relaunch', 'exit 0']);
});

test('the watcher mirrors the convention: it exports the supervised flag and restarts on the relaunch exit code', () => {
    const watcher = fs.readFileSync(path.join(root, 'bin', 'launchers-launcher-watcher.sh'), 'utf8');
    assert.match(watcher, new RegExp(`^RELAUNCH_RC=${RELAUNCH_EXIT_CODE}$`, 'm'));
    assert.match(watcher, new RegExp(`^export ${SUPERVISED_ENV}=1$`, 'm'));
    assert.match(watcher, /"\$LAUNCHER_RC" -eq "\$RELAUNCH_RC"/);
});
