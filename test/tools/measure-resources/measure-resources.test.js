'use strict';

// tools/measure-resources/measure-resources.js — the command line: options, and whole runs on a fake /proc folder (finding the
// launcher by its app folder's package.json, --pid, --json, the errors). No live launcher needed.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../../helpers/fs.js');
const { parseArgs, main } = require('../../../tools/measure-resources/measure-resources.js');
const { findAppMains, readSnapshot } = require('../../../tools/measure-resources/proc-snapshot.js');

/** Writes one process into a fake /proc: stat, cmdline (Chromium's space-joined form), smaps_rollup, fdinfo, cwd. */
function writeProc(root, { pid, ppid, comm = 'electron', cmd, ticks = 0, cticks = 0, pssKb = null, fdinfo = [], cwd = null }) {
    const dir = path.join(root, String(pid));
    fs.mkdirSync(path.join(dir, 'fdinfo'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'stat'), `${pid} (${comm}) S ${ppid} ${pid} ${pid} 0 -1 4194560 0 0 0 0 ${ticks} 0 ${cticks} 0 20 0 1 0 ${pid} 0 0\n`);
    fs.writeFileSync(path.join(dir, 'cmdline'), `${cmd}\0`);
    if (pssKb != null) fs.writeFileSync(path.join(dir, 'smaps_rollup'), `00010000-7fff [rollup]\nRss: 1 kB\nPss: ${pssKb} kB\n`);
    fdinfo.forEach((text, i) => fs.writeFileSync(path.join(dir, 'fdinfo', String(20 + i)), text));
    if (cwd) fs.symlinkSync(cwd, path.join(dir, 'cwd'));
}

/** A launcher in an app folder named by its package.json, plus an unrelated Electron app. `tick` advances the CPU counters. */
function fakeSystem() {
    const root = tmpDir('gl-measure-');
    const proc = path.join(root, 'proc');
    const app = path.join(root, 'launchers-launcher');
    fs.mkdirSync(app, { recursive: true });
    fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'launchers-launcher' }));
    const other = path.join(root, 'other-app');
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, 'package.json'), JSON.stringify({ name: 'something-else' }));
    const bin = `${app}/node_modules/electron/dist/electron`;
    const drm = 'drm-client-id:\t5\ndrm-memory-vram:\t102400 KiB\ndrm-memory-gtt:\t10240 KiB\n';
    const write = (step) => {
        fs.rmSync(proc, { recursive: true, force: true });
        writeProc(proc, { pid: 1, ppid: 0, comm: 'systemd', cmd: '/usr/lib/systemd/systemd --user' });
        // relative app argument → resolved against the process's cwd
        writeProc(proc, { pid: 100, ppid: 1, cmd: `${bin} --ozone-platform=wayland .`, cwd: app, ticks: 50 + step * 10, cticks: step * 30, pssKb: 112640 });
        writeProc(proc, { pid: 101, ppid: 100, cmd: `${bin} --type=zygote --no-zygote-sandbox`, pssKb: 10240 });
        writeProc(proc, { pid: 102, ppid: 101, cmd: `${bin} --type=gpu-process`, ticks: 20 + step * 5, pssKb: 66560, fdinfo: [drm, drm, 'pos:\t0\n'] });
        writeProc(proc, { pid: 103, ppid: 100, cmd: `${bin} --type=renderer`, ticks: 30 + step * 8, pssKb: 97280 });
        writeProc(proc, { pid: 200, ppid: 100, comm: 'flatpak', cmd: 'flatpak run org.example.Game' });
        writeProc(proc, { pid: 500, ppid: 1, cmd: `${other}/node_modules/electron/dist/electron ${other}` });
    };
    return { proc, app, bin, write };
}

/** Runs the CLI over a two-step fake: the second snapshot is written while it "sleeps"; a 10 s window, 100 ticks/s. */
async function run(args, sys = fakeSystem()) {
    sys.write(0);
    const out = [];
    const err = [];
    let clock = 0;
    const code = await main([...args, '--proc', sys.proc], {
        sleep: async () => { clock += 10000; sys.write(1); },
        now: () => clock, clkTck: () => 100, out: (s) => out.push(s), err: (s) => err.push(s),
    });
    return { code, out: out.join('\n'), err: err.join('\n'), sys };
}

test('parseArgs — defaults, values, --flag=value, errors', () => {
    assert.deepEqual(parseArgs([]), { pid: 0, seconds: 10, threads: false, json: false, proc: '/proc', help: false });
    const o = parseArgs(['--pid', '42', '--seconds=2.5', '--threads', '--json']);
    assert.deepEqual([o.pid, o.seconds, o.threads, o.json], [42, 2.5, true, true]);
    assert.throws(() => parseArgs(['--pid', 'x']), /--pid needs a process id/);
    assert.throws(() => parseArgs(['--seconds', '0']), /--seconds needs a number/);
    assert.throws(() => parseArgs(['--seconds', '9999']), /--seconds needs a number/);
    assert.throws(() => parseArgs(['--seconds']), /needs a value/);
    assert.throws(() => parseArgs(['--nope']), /Unknown option/);
});

test('findAppMains — the Electron whose app folder (cwd-relative here) is launchers-launcher; not the other app', () => {
    const sys = fakeSystem();
    sys.write(0);
    assert.deepEqual(findAppMains(readSnapshot(sys.proc), sys.proc, 'launchers-launcher'), [{ pid: 100, electron: sys.bin, appDir: sys.app }]);
});

test('a whole run — found without --pid; the table with CPU, PSS, GPU memory, the reaped children and the excluded game', async () => {
    const { code, out, err } = await run([]);
    assert.equal(code, 0, err);
    assert.match(err, /Sampling PID 100 for 10 s/);
    assert.match(out, /^ {2}100 +main +1\.00 +110\.0$/m);
    assert.match(out, /^ {2}102 +gpu-process +0\.50 +65\.0$/m);
    assert.match(out, /^ {2}103 +renderer +0\.80 +95\.0$/m);
    assert.match(out, /^ +total +2\.30 +280\.0$/m);
    assert.match(out, /Reaped child processes: 3\.00 %/);
    assert.match(out, /VRAM 100\.0 MiB, GTT 10\.0 MiB \(1 DRM client\)/);
    assert.match(out, /Excluded .*: 200 flatpak$/m);
    assert.match(out, /Orphaned Electron helpers .*: none$/m);
});

test('--json — the report object; --pid picks the main directly', async () => {
    const { code, out } = await run(['--json', '--pid', '100']);
    assert.equal(code, 0);
    const r = JSON.parse(out);
    assert.equal(r.mainPid, 100);
    assert.deepEqual(r.processes.map((p) => p.label), ['main', 'zygote', 'renderer', 'gpu-process']);
    assert.equal(r.reapedChildrenCpuPct, 3);
    assert.equal(r.windowSeconds, 10);
});

test('errors — no launcher, a helper pid, a missing pid, bad options', async () => {
    const sys = fakeSystem();
    sys.write(0);
    fs.rmSync(path.join(sys.app, 'package.json'));
    const none = await run([], { ...sys, write: () => {} });
    assert.equal(none.code, 1);
    assert.match(none.err, /No running Launchers Launcher found/);
    const helper = await run(['--pid', '103']);
    assert.equal(helper.code, 1);
    assert.match(helper.err, /103 is an Electron renderer process/);
    assert.equal((await run(['--pid', '4242'])).code, 1);
    const bad = await run(['--seconds', '-1']);
    assert.equal(bad.code, 2);
    assert.match(bad.err, /Measures a running Launchers Launcher/);
    const help = await run(['--help']);
    assert.equal(help.code, 0);
    assert.match(help.out, /npm run measure-resources/);
});
