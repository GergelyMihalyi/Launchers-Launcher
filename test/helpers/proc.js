'use strict';

// A real, short-lived process under a chosen process name (`comm`), for the checks that tell a live PID from a PID reused by another
// program (`steam.pid`): this Node (the Electron one under `test:electron`) renames itself by writing `/proc/self/comm`, then idles.
// Not a symlink called `<name>` to `sleep` (the kernel names a process after the file it was exec'd by): uutils ≥ 0.10 — Ubuntu
// 26.04's coreutils, a multicall binary — exits at once with "Security violation: Requested utility `<name>` does not match executable
// name", `argv0: 'sleep'` or not (seen on CI 2026-12-09, reproduced in an ubuntu:26.04 container).

const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { readProcStat } = require('../../lib/proc/proc-stat.js');

const COMM_WAIT_MS = 5000;
const NAMED_IDLE = "require('node:fs').writeFileSync('/proc/self/comm', process.argv[1]); setTimeout(() => {}, 30000);";

// The comm of a LIVE process (a zombie / gone one → null, `readProcStat`): an exited child still shows its comm until it is reaped.
const liveCommOf = (pid) => { const st = readProcStat(pid); return st ? st.comm : null; };

// Until /proc shows the process alive under `name` — or a clear error, not a later "not running" assertion.
async function waitForComm(child, name) {
    const deadline = performance.now() + COMM_WAIT_MS;
    let comm = liveCommOf(child.pid);
    while (comm !== name && performance.now() < deadline) {
        await sleep(5);
        comm = liveCommOf(child.pid);
    }
    if (comm !== name) throw new Error(`spawnNamed: pid ${child.pid} never ran as "${name}" (comm: ${comm}, exit: ${child.exitCode})`);
}

/**
 * @param {string} name the comm (at most 15 characters) @param {import('node:test').TestContext} t killed after the test
 * @returns {Promise<import('node:child_process').ChildProcess>} once it runs under `name`
 */
async function spawnNamed(name, t) {
    const child = spawn(process.execPath, ['-e', NAMED_IDLE, name], { stdio: 'ignore' });
    t.after(() => child.kill('SIGKILL'));
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    await waitForComm(child, name);
    return child;
}

module.exports = { spawnNamed };
