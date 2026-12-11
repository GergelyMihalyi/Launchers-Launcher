'use strict';

// bin/launchers-launcher-bt-trigger.sh — the start-up sweep (a pad already connected when the listener starts) runs ONCE per
// user-manager lifetime: a restart of the unit in the same session must not run a full TV-mode entry over the desktop. The real
// script is run from a temp copy next to a FAKE tv-mode-enter.sh (it only records the call), with fake `bluetoothctl` / `gdbus`,
// a temp HOME and runtime folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { tmpDir } = require('../helpers/fs.js');

const SCRIPT = path.join(__dirname, '..', '..', 'bin', 'launchers-launcher-bt-trigger.sh');

function sandbox() {
    const root = tmpDir('gl-bt-sweep-');
    const dirs = Object.fromEntries(['bin', 'fakebin', 'home', 'run'].map((d) => [d, path.join(root, d)]));
    for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
    fs.copyFileSync(SCRIPT, path.join(dirs.bin, 'bt-trigger.sh'));
    const exe = (file, body) => fs.writeFileSync(file, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    exe(path.join(dirs.bin, 'tv-mode-enter.sh'), 'echo ENTER >> "$HOME/enter.log"');
    exe(path.join(dirs.fakebin, 'bluetoothctl'), [
        'case "$1 $2" in',
        '  "devices Connected") echo "Device 02:00:00:00:00:B2 Wireless Controller" ;;',
        '  "info "*) printf \'Device %s\\n\\tIcon: input-gaming\\n\\tConnected: yes\\n\' "$2" ;;',
        'esac',
    ].join('\n'));
    exe(path.join(dirs.fakebin, 'gdbus'), 'exec sleep 30');
    return dirs;
}

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

// Runs the listener until `done(newLogText)` holds (or 5 s), then kills its process group.
async function runOnce(dirs, managerPid, done) {
    const log = path.join(dirs.home, '.local', 'share', 'launchers-launcher-bt-trigger.log');
    fs.mkdirSync(path.dirname(log), { recursive: true });
    const before = read(log).length;
    const child = spawn('bash', [path.join(dirs.bin, 'bt-trigger.sh')], {
        detached: true, stdio: 'ignore',
        env: { ...process.env, HOME: dirs.home, XDG_RUNTIME_DIR: dirs.run, MANAGERPID: String(managerPid),
            PATH: `${dirs.fakebin}:${process.env.PATH}` },
    });
    try {
        for (let waited = 0; waited < 5000 && !done(read(log).slice(before)); waited += 25) {
            await new Promise((r) => { setTimeout(r, 25); });
        }
        return read(log).slice(before);
    } finally {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ }
    }
}

test('bt-trigger — the start-up sweep runs once per session, not again when the unit restarts', { skip: process.platform !== 'linux' }, async () => {
    const dirs = sandbox();
    const enters = () => read(path.join(dirs.home, 'enter.log')).split('\n').filter(Boolean).length;
    const entered = (n) => () => enters() >= n;
    const first = await runOnce(dirs, 4242, entered(1));
    assert.match(first, /start-up sweep: 02:00:00:00:00:B2 connected/);
    assert.equal(enters(), 1, first);
    const restart = await runOnce(dirs, 4242, (text) => /start-up sweep/.test(text));
    assert.match(restart, /start-up sweep skipped/);
    assert.equal(enters(), 1, 'a restart in the same session: no TV-mode entry');
    await runOnce(dirs, 4343, entered(2)); // a new login: a new user manager
    assert.equal(enters(), 2);
});
