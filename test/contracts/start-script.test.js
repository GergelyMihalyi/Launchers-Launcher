'use strict';

// bin/start.sh + bin/start-plan.js — the launcher's start. The shell script must REPLACE itself with Electron (`exec`): no
// wrapper process may wait beside the launcher (a Node + npm wrapper cost ~75 MB for the whole run), and the watcher's crash
// restart reads Electron's own exit code. Run on a copy of the two files with a fake plan + a fake Electron.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const { formatStartPlan } = require('../../bin/start-plan.js');

const root = path.join(__dirname, '..', '..');

test('formatStartPlan — electron + ozone always; display variables only when missing from the env', () => {
    assert.equal(formatStartPlan({ platform: 'wayland' }, '/e', {}), 'electron=/e\nozone=wayland\n');
    assert.equal(formatStartPlan({ platform: 'wayland', waylandDisplay: 'wayland-1' }, '/e', {}),
        'electron=/e\nozone=wayland\nwayland_display=wayland-1\n');
    assert.equal(formatStartPlan({ platform: 'wayland', waylandDisplay: 'wayland-1' }, '/e', { WAYLAND_DISPLAY: 'w' }),
        'electron=/e\nozone=wayland\n');
    assert.equal(formatStartPlan({ platform: 'x11', display: ':0' }, '/e', {}), 'electron=/e\nozone=x11\ndisplay=:0\n');
    assert.equal(formatStartPlan({ platform: 'x11', display: ':0\nevil=1' }, '/e', {}), 'electron=/e\nozone=x11\n');
});

/** A copy of bin/start.sh with a fake bin/start-plan.js that prints `plan`; returns the folder. */
function fakeRepo(planLines) {
    const dir = tmpDir('start-sh-');
    fs.mkdirSync(path.join(dir, 'bin'));
    fs.copyFileSync(path.join(root, 'bin', 'start.sh'), path.join(dir, 'bin', 'start.sh'));
    writeFile(dir, 'bin/start-plan.js', `process.stdout.write(${JSON.stringify(planLines.join('\n') + '\n')});`);
    return dir;
}

function fakeElectron(dir, exitCode) {
    // Prints its own PID, its args and WAYLAND_DISPLAY, then exits with the given code.
    const p = writeFile(dir, 'fake-electron', [
        '#!/bin/bash',
        'echo "pid=$$"',
        'echo "args=$*"',
        'echo "wd=${WAYLAND_DISPLAY:-}"',
        `exit ${exitCode}`,
    ].join('\n') + '\n');
    fs.chmodSync(p, 0o755);
    return p;
}

test('bin/start.sh — execs Electron (same PID), passes the ozone switch, the repo, the args and the exit code', () => {
    const dir = tmpDir('start-sh-electron-');
    const electron = fakeElectron(dir, 7);
    const repo = fakeRepo([`electron=${electron}`, 'ozone=wayland', 'wayland_display=wayland-9']);
    // `bash -c 'echo $$; exec bash start.sh'` — the outer PID stays the same through both execs if no wrapper remains.
    const res = spawnSync('bash', ['-c', 'echo "outer=$$"; exec bash "$0" --foo', path.join(repo, 'bin', 'start.sh')],
        { encoding: 'utf8', env: { ...process.env, WAYLAND_DISPLAY: '' } });
    assert.equal(res.status, 7, res.stderr);
    const out = Object.fromEntries(res.stdout.trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)));
    assert.equal(out.pid, out.outer, 'Electron must replace the shell (exec), not run under it');
    assert.equal(out.args, `--ozone-platform=wayland ${fs.realpathSync(repo)} --foo`);
    assert.equal(out.wd, 'wayland-9');
});

test('bin/start.sh — a bad plan fails with a non-zero exit, without starting anything', () => {
    const dir = tmpDir('start-sh-bad-');
    const electron = fakeElectron(dir, 0);
    for (const plan of [[`electron=${electron}`, 'ozone=gtk'], ['electron=/nonexistent/electron', 'ozone=x11']]) {
        const res = spawnSync('bash', [path.join(fakeRepo(plan), 'bin', 'start.sh')], { encoding: 'utf8' });
        assert.notEqual(res.status, 0);
        assert.doesNotMatch(res.stdout, /pid=/);
        assert.match(res.stderr, /^start: /m);
    }
});

test('the watcher and the menu icon start through bin/start.sh (the watcher keeps npm start as a fallback)', () => {
    const watcher = fs.readFileSync(path.join(root, 'bin', 'launchers-launcher-watcher.sh'), 'utf8');
    assert.match(watcher, /exec bash bin\/start\.sh/);
    assert.match(watcher, /exec npm start/);
    const show = fs.readFileSync(path.join(root, 'bin', 'launchers-launcher-show.sh'), 'utf8');
    assert.doesNotMatch(show, /npm start\s*>>/);
});
