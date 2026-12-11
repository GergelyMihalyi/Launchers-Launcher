'use strict';

// lib/launch/running.js — "is this launcher already running?" discovery.
// `parseProcessList` is a pure parser; `isLauncherRunning`/`detectRunningLaunchers` test the
// Steam branch with a temp `steam.pid`, the rest with "no such process" input (independent of
// whether the flatpak is installed on the test machine).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers/fs.js');
const { spawnNamed } = require('../helpers/proc.js');
const {
    parseProcessList, procProcessList, createProbe, isLauncherRunning, detectRunningLaunchers, runningProcessNames,
} = require('../../lib/launch/running.js');

function tmpHomeWithSteamPid(pid) {
    const home = tmpDir('gl-running-');
    fs.mkdirSync(path.join(home, '.steam'), { recursive: true });
    fs.writeFileSync(path.join(home, '.steam', 'steam.pid'), String(pid));
    return home;
}

test('isLauncherRunning — Steam: with a live steam.pid { running, pid }', async (t) => {
    const steam = await spawnNamed('steam', t);
    const home = tmpHomeWithSteamPid(steam.pid);
    assert.deepEqual(
        await isLauncherRunning({ id: 'steam', name: 'Steam', cmd: 'steam', args: [] }, home),
        { running: true, pid: steam.pid },
    );
});

test('isLauncherRunning — Steam: with a dead steam.pid not running', async () => {
    const home = tmpHomeWithSteamPid(999999999);
    assert.deepEqual(
        await isLauncherRunning({ id: 'steam', cmd: 'steam', args: [] }, home),
        { running: false, pid: null },
    );
});

test('isLauncherRunning — native binary: not running for a nonexistent command', async () => {
    const r = await isLauncherRunning({ id: 'x', name: 'X', cmd: 'gl-no-such-binary-xyz', args: [] });
    assert.deepEqual(r, { running: false, pid: null });
});

test('isLauncherRunning — flatpak: not running for a non-running appid', async () => {
    const r = await isLauncherRunning({
        id: 'y', name: 'Y', cmd: 'flatpak', args: ['run', 'com.example.definitely.not.running'],
    });
    assert.equal(r.running, false);
});

test('isLauncherRunning — does not throw for a null launcher', async () => {
    assert.deepEqual(await isLauncherRunning(null), { running: false, pid: null });
});

test('detectRunningLaunchers — returns only the running ones, id → { pid }', async (t) => {
    const steam = await spawnNamed('steam', t);
    const home = tmpHomeWithSteamPid(steam.pid);
    const found = await detectRunningLaunchers([
        { id: 'steam', cmd: 'steam', args: [] },
        { id: 'ghost', cmd: 'gl-no-such-binary-xyz', args: [] },
    ], home);
    assert.deepEqual([...found.keys()], ['steam']);
    assert.equal(found.get('steam').pid, steam.pid);
});

test('parseProcessList — exact name match (cut to 15 characters), the first PID', () => {
    const ps = [
        '    1 systemd',
        '  812 steamwebhelper',
        ' 4242 retroarch',
        ' 5000 retroarch',
        ' 6001 averyveryverylo', // the kernel's comm is truncated to 15 characters
        ' 7000 Web Content',
    ].join('\n');
    assert.equal(parseProcessList(ps, 'retroarch'), 4242);
    assert.equal(parseProcessList(ps, 'retro'), null); // no partial match
    assert.equal(parseProcessList(ps, 'averyveryverylongname'), 6001);
    assert.equal(parseProcessList(ps, 'Web Content'), 7000); // name with a space
    assert.equal(parseProcessList('', 'x'), null);
    assert.equal(parseProcessList(ps, ''), null);
});

test('procProcessList — `<pid> <comm>` lines like `ps -o pid=,comm=` (no zombie, no non-pid entry); /proc unreadable → null', () => {
    const root = tmpDir('gl-proc-');
    const proc = (pid, stat) => {
        fs.mkdirSync(path.join(root, pid));
        fs.writeFileSync(path.join(root, pid, 'stat'), stat);
    };
    proc('4242', '4242 (retroarch) S 1 4242\n');
    proc('7000', '7000 (Web Content) R 1 7000\n');
    proc('9000', '9000 (steam) Z 1 9000\n'); // a zombie never counts as running
    fs.mkdirSync(path.join(root, 'self'));
    fs.mkdirSync(path.join(root, '8000')); // exited between readdir and read: skipped
    const out = procProcessList(undefined, root);
    assert.deepEqual(out.split('\n').sort(), ['4242 retroarch', '7000 Web Content']);
    assert.equal(parseProcessList(out, 'retroarch'), 4242);
    assert.equal(parseProcessList(out, 'steam'), null);
    // The owner filter: the temp dirs are ours, another uid sees nothing.
    assert.equal(procProcessList(process.getuid(), root).split('\n').length, 2);
    assert.equal(procProcessList(2147483000, root), '');
    assert.equal(procProcessList(undefined, path.join(root, 'no-such-dir')), null);
});

test('procProcessList — on the real /proc it sees this test process under its own comm', () => {
    const self = fs.readFileSync('/proc/self/comm', 'utf8').trim();
    assert.equal(parseProcessList(procProcessList(process.getuid()), self) !== null, true);
});

test('createProbe — the Promise of the external command is memoized within a round', () => {
    const probe = createProbe();
    assert.equal(probe.processList(), probe.processList());
    assert.equal(probe.flatpakPs(), probe.flatpakPs());
});

// The flatpak Steam's `steam.pid` is a number in the sandbox PID namespace (`103` on the T410) —
// meaningless on the host. The flatpak Steam is detected by `flatpak ps` (in production it did not show as running).
const FLATPAK_STEAM = { id: 'steam', name: 'Steam', cmd: 'flatpak', args: ['run', 'com.valvesoftware.Steam', '-gamepadui', '-tenfoot'] };

test('isLauncherRunning — flatpak Steam: flatpak ps decides, not steam.pid', async () => {
    const home = tmpHomeWithSteamPid(999999999); // dead native pid → do not look at it
    const probe = { flatpakPs: async () => 'com.valvesoftware.Steam\t4242\n', processList: async () => '' };
    assert.deepEqual(await isLauncherRunning(FLATPAK_STEAM, home, probe), { running: true, pid: 4242 });
    const none = { flatpakPs: async () => 'org.libretro.RetroArch\t77\n', processList: async () => '' };
    assert.deepEqual(await isLauncherRunning(FLATPAK_STEAM, home, none), { running: false, pid: null });
});

test('processEnvHas — every entry present in /proc/<pid>/environ; unreadable / no pid / empty env → false', () => {
    const { processEnvHas } = require('../../lib/launch/running.js');
    const environ = 'HOME=/h\0MANGOHUD=1\0MANGOHUD_CONFIG=fps,cpu_stats\0';
    const read = () => environ;
    assert.equal(processEnvHas(5, { MANGOHUD: '1', MANGOHUD_CONFIG: 'fps,cpu_stats' }, read), true);
    assert.equal(processEnvHas(5, { MANGOHUD: '1', MANGOHUD_CONFIG: 'fps' }, read), false);
    assert.equal(processEnvHas(null, { MANGOHUD: '1' }, read), false);
    assert.equal(processEnvHas(5, {}, read), false);
    assert.equal(processEnvHas(5, { MANGOHUD: '1' }, () => { throw new Error('ENOENT'); }), false);
});

test('processEnvOf — /proc/<pid>/environ as a map (a value may hold `=`); unreadable / no pid → null', () => {
    const { processEnvOf } = require('../../lib/launch/running.js');
    const read = () => 'HOME=/h\0LSFGVK_ENV=1\0X=a=b\0\0broken\0';
    assert.deepEqual(processEnvOf(5, read), { HOME: '/h', LSFGVK_ENV: '1', X: 'a=b' });
    assert.equal(processEnvOf(null, read), null);
    assert.equal(processEnvOf(5, () => { throw new Error('ENOENT'); }), null);
});

test('runningProcessNames — the given names running as this user (this test process itself); empty list → no `ps` at all', async () => {
    // Our own `comm`, not the executable's name: Node 24 names its main thread "MainThread" (Electron's Node keeps "electron").
    const self = fs.readFileSync('/proc/self/comm', 'utf8').trim();
    assert.deepEqual(await runningProcessNames([self, 'gl-no-such-proc'], process.getuid()), [self]);
    // Another user's view (an unused uid) does not see our own process.
    assert.deepEqual(await runningProcessNames([self], 2147483000), []);
    assert.deepEqual(await runningProcessNames([]), []);
});
