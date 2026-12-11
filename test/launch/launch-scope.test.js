'use strict';

// lib/launch/launch-scope.js — a launched native program in its own systemd user scope (out of the watcher unit's cgroup).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const {
    parseSystemdVersion, scopeFlags, scopeUnitName, scopedSpawn, createLaunchScope,
} = require('../../lib/launch/launch-scope.js');

const FIXTURE = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'host-output', 'systemd-run-version', 'fedora-45-kde.txt'), 'utf8');

test('parseSystemdVersion — the real output; anything else → null', () => {
    assert.equal(parseSystemdVersion(FIXTURE), 262);
    assert.equal(parseSystemdVersion('systemd 252 (252.33-1~deb12u1)\n+PAM'), 252);
    assert.equal(parseSystemdVersion(''), null);
    assert.equal(parseSystemdVersion('bash: systemd-run: command not found'), null);
});

test('scopeFlags — `--expand-environment=no` from systemd 254 on (older ones never expanded, nor know the flag)', () => {
    assert.ok(scopeFlags(262).includes('--expand-environment=no'));
    assert.ok(scopeFlags(254).includes('--expand-environment=no'));
    assert.ok(!scopeFlags(253).includes('--expand-environment=no'));
    assert.deepEqual(scopeFlags(253), ['--user', '--scope', '--quiet', '--collect']);
});

test('scopeUnitName — the app-scope convention, a valid and readable app id', () => {
    assert.equal(scopeUnitName('steam-game-570', '42_1'), 'app-launchers\\x2dlauncher-steam_game_570-42_1.scope');
    assert.equal(scopeUnitName('retroarch:snes:Super Mario World', '1_2'), 'app-launchers\\x2dlauncher-retroarch:snes:Super_Mario_World-1_2.scope');
    const long = scopeUnitName(`retroarch-rom:/mnt/roms/${'x'.repeat(300)}.sfc`, '1_3');
    assert.ok(long.length < 140, 'truncated');
    assert.equal(scopeUnitName('', '1_4'), 'app-launchers\\x2dlauncher-app-1_4.scope');
});

test('scopedSpawn — a found native program in a scope, args verbatim; flatpak / no capability / not found: as is', () => {
    const dir = tmpDir('gl-scope-');
    const exe = writeFile(dir, 'game', '#!/bin/sh\n');
    fs.chmodSync(exe, 0o755);
    const flags = scopeFlags(262);
    const launch = { appId: 'custom-1', cmd: 'game', args: ['--rom', '/mnt/roms/a$b c.iso'], envPath: dir };
    assert.deepEqual(scopedSpawn(launch, flags, '9_1'), {
        cmd: 'systemd-run',
        args: [...flags, '--unit=app-launchers\\x2dlauncher-custom_1-9_1.scope', '--', exe, '--rom', '/mnt/roms/a$b c.iso'],
        unit: 'app-launchers\\x2dlauncher-custom_1-9_1.scope',
    });
    const flatpak = { appId: 'x', cmd: 'flatpak', args: ['run', 'org.x.Y'], envPath: dir };
    assert.deepEqual(scopedSpawn(flatpak, flags, '9_2'), { cmd: 'flatpak', args: ['run', 'org.x.Y'], unit: null });
    assert.deepEqual(scopedSpawn(launch, null, '9_3'), { cmd: 'game', args: launch.args, unit: null });
    const missing = { ...launch, cmd: 'no-such-game' };
    assert.deepEqual(scopedSpawn(missing, flags, '9_4'), { cmd: 'no-such-game', args: launch.args, unit: null },
        'not found: the plain spawn reports ENOENT itself');
});

function fakeExec(answers) {
    const calls = [];
    return {
        calls,
        execFileAsync: async (cmd, args) => {
            calls.push([cmd, ...args]);
            const a = answers.shift();
            if (a instanceof Error) throw a;
            return { stdout: a || '' };
        },
    };
}

test('createLaunchScope — probed on: the empty test scope uses the same flags, each launch gets its own unit', async () => {
    const dir = tmpDir('gl-scope-');
    fs.chmodSync(writeFile(dir, 'game', 'x'), 0o755);
    const logs = [];
    const { calls, execFileAsync } = fakeExec([FIXTURE, '']);
    const scope = createLaunchScope({ execFileAsync, env: () => ({}), log: (m) => logs.push(m), timeoutMs: 100 });
    const launch = { appId: 'a', cmd: 'game', args: [], envPath: dir };
    assert.equal(scope.wrap(launch).unit, null, 'before the probe answers: the plain spawn');
    await scope.probe();
    assert.deepEqual(calls, [['systemd-run', '--version'], ['systemd-run', ...scopeFlags(262), '--', 'true']]);
    const a = scope.wrap(launch);
    const b = scope.wrap(launch);
    assert.equal(a.cmd, 'systemd-run');
    assert.notEqual(a.unit, b.unit);
    assert.match(logs.join('\n'), /Launch scope: on \(systemd 262\)/);
});

test('createLaunchScope — no user manager / unknown version: off, never rejects', async () => {
    const launch = { appId: 'a', cmd: 'sh', args: [] };
    for (const answers of [[FIXTURE, new Error('Failed to connect to bus: No medium found')], ['garbage'], [new Error('ENOENT')]]) {
        const logs = [];
        const scope = createLaunchScope({ ...fakeExec(answers), env: () => ({}), log: (m) => logs.push(m), timeoutMs: 100 });
        await scope.probe();
        assert.equal(scope.wrap(launch).unit, null);
        assert.match(logs.join('\n'), /Launch scope: off/);
    }
});

// The real systemd-run, where this machine has a user manager (skipped elsewhere, e.g. a CI container): the program runs with the
// SAME PID as the spawned process, its args verbatim (a `$` too), in the named scope's cgroup.
const realScope = spawnSync('systemd-run', ['--user', '--scope', '--quiet', '--collect', '--', 'true'], { timeout: 5000 }).status === 0;
test('real systemd-run — same PID, args verbatim, its own scope', { skip: realScope ? false : 'no systemd user manager here' }, async () => {
    const scope = createLaunchScope({
        execFileAsync: (cmd, args, opts) => new Promise((resolve, reject) => {
            const r = spawnSync(cmd, args, { ...opts, encoding: 'utf8' });
            if (r.status === 0) resolve({ stdout: r.stdout }); else reject(new Error(r.stderr || `exit ${r.status}`));
        }),
        env: () => process.env, log: () => {}, timeoutMs: 5000,
    });
    await scope.probe();
    const spec = scope.wrap({ appId: 'test-game', cmd: 'sh', args: ['-c', 'echo "$$|$1"; cat /proc/self/cgroup', 'sh', 'a$HOME b'] });
    assert.ok(spec.unit, 'wrapped');
    const child = spawn(spec.cmd, spec.args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    const code = await new Promise((resolve) => child.on('close', resolve));
    assert.equal(code, 0);
    const [first, cgroup] = out.split('\n');
    assert.equal(first, `${child.pid}|a$HOME b`);
    assert.ok(cgroup.endsWith(`/${spec.unit}`), cgroup);
});
