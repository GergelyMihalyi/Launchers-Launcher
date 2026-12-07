'use strict';

// tools/install-smoke.sh — the parts that run without a container engine: `--help` and the target
// validation (an unknown name fails BEFORE podman is looked for or a container starts). The real run
// (podman, network, several minutes per distro) is by hand: docs/dev/testing.md#install-smoke-test-in-containers.
// `bash -n` + shellcheck: test/contracts/shell.test.js (every tools/*.sh).

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const SCRIPT = path.join(root, 'tools', 'install-smoke.sh');

test('install-smoke.sh — executable, --help names the default distros and the install flags', () => {
    assert.ok(fs.statSync(SCRIPT).mode & 0o111, 'no +x bit');
    const out = execFileSync('bash', [SCRIPT, '--help'], { encoding: 'utf8' });
    assert.match(out, /install\.sh --yes --no-autostart/);
    assert.match(out, /debian, fedora and arch/);
    assert.match(out, /fedora=\S+ +a name with another image/);
});

test('install-smoke.sh — an unknown distro fails before any container engine is needed', () => {
    // CONTAINER_ENGINE points nowhere: reaching the engine check would give a different message
    const res = spawnSync('bash', [SCRIPT, 'debian', 'gentoo'], {
        encoding: 'utf8',
        env: { ...process.env, CONTAINER_ENGINE: '/nonexistent/podman' },
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /unknown distro: gentoo/);
});

test('install-smoke.sh — runs install.sh with the flags the installer accepts', () => {
    const smoke = fs.readFileSync(SCRIPT, 'utf8');
    const help = execFileSync('bash', [path.join(root, 'install.sh'), '--help'], { encoding: 'utf8' });
    const calls = [...smoke.matchAll(/\.\/install\.sh ((?:--[a-z-]+ ?)+)/g)].flatMap((m) => m[1].trim().split(' '));
    assert.ok(calls.includes('--no-autostart'), 'no install.sh call found');
    for (const flag of new Set(calls)) assert.ok(help.includes(flag), `install.sh --help has no ${flag}`);
});
