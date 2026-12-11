'use strict';

// The launcher's run lock (the watcher writes it, the BT trigger and the menu icon's show script read it): one path in the runtime
// folder (a tmpfs — a lock left behind by a power cut must not name a PID the next boot reused), and one `launcher_pid_alive`, which
// also checks what the PID runs. The function is extracted from the watcher and run against real processes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const bin = path.join(__dirname, '..', '..', 'bin');
const read = (name) => fs.readFileSync(path.join(bin, name), 'utf8');
const SCRIPTS = ['launchers-launcher-watcher.sh', 'launchers-launcher-bt-trigger.sh', 'launchers-launcher-show.sh'];
const fnOf = (src) => /^launcher_pid_alive\(\) \{[\s\S]*?^\}$/m.exec(src);

test('the three scripts: the lock in the runtime folder, the same identity check', () => {
    const bodies = SCRIPTS.map((name) => {
        const src = read(name);
        assert.match(src, /^RUN_LOCK="\$(\{XDG_RUNTIME_DIR:-\/run\/user\/\$\(id -u\)\}|XDG_RUNTIME_DIR)\/launchers-launcher\.lock"$/m, name);
        const fn = fnOf(src);
        assert.ok(fn, `${name}: launcher_pid_alive()`);
        assert.match(src, /launcher_pid_alive "\$/, `${name}: used`);
        return fn[0];
    });
    assert.equal(new Set(bodies).size, 1, 'one body in all three');
});

test('launcher_pid_alive — a live launcher process only, not any live PID', { skip: process.platform !== 'linux' }, async (t) => {
    const fn = fnOf(read(SCRIPTS[0]))[0];
    const alive = (pid) => spawnSync('bash', ['-c', `${fn}\nlauncher_pid_alive "$1"`, 'x', String(pid)], { timeout: 10000 }).status === 0;
    const run = (argv0) => {
        const p = spawn('bash', ['-c', `exec -a "${argv0}" sleep 30`], { stdio: 'ignore' });
        t.after(() => p.kill('SIGKILL'));
        return p;
    };
    const electron = run('/opt/ll/node_modules/electron/dist/electron');
    const other = run('sleep');
    await new Promise((r) => setTimeout(r, 100)); // the exec
    assert.equal(alive(electron.pid), true);
    assert.equal(alive(other.pid), false, 'a reused PID: alive, but not the launcher');
    assert.equal(alive(2 ** 22 + 1), false, 'no such PID');
    assert.equal(alive(''), false, 'an empty lock');
});
