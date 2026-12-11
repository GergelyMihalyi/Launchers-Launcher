'use strict';

// install.sh — portable smoke test: argument handling + `--help`. The `bash -n` syntax check
// + `shellcheck` are in `test/contracts/shell.test.js` (every `bin/*.sh` + `install.sh`). A real
// `--dry-run` run is machine-dependent (prerequisite checks), that must be checked by hand.

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { tmpDir, writeFile } = require('../helpers/fs.js');

const SCRIPT = path.join(__dirname, '..', '..', 'install.sh');

test('install.sh — exists and is executable', () => {
    const st = fs.statSync(SCRIPT);
    assert.ok(st.mode & 0o111, 'no +x bit');
});

test('install.sh --help — exits with 0, lists the 3 modes', () => {
    const out = execFileSync('bash', [SCRIPT, '--help'], { encoding: 'utf8' });
    assert.match(out, /--dry-run/);
    assert.match(out, /--uninstall/);
    assert.match(out, /--help/);
});

test('install.sh --bogus — non-zero exit code for an unknown option', () => {
    assert.throws(() => execFileSync('bash', [SCRIPT, '--bogus'], { stdio: 'pipe' }));
});

test('install.sh --help — the package install options (--yes / --no-packages / --no-autostart)', () => {
    const out = execFileSync('bash', [SCRIPT, '--help'], { encoding: 'utf8' });
    assert.match(out, /--yes/);
    assert.match(out, /--no-packages/);
    assert.match(out, /--no-autostart/);
});

// The full `--dry-run` path with a narrowed PATH (no node / pactl / kscreen-doctor …) and a
// fake Debian os-release: the missing ones collect into ONE apt-get command, and Node goes to
// the per-user download. A TEMPORARY HOME: the real one would break the test on a machine that
// already has a per-user Node — `~/.local/share/launchers-launcher/node` — since the "download
// Node" branch would not run. The repo itself may live anywhere (it is NOT under this HOME).
const repoDir = fs.realpathSync(path.join(__dirname, '..', '..'));

function fakeHome() {
    return tmpDir('install-sh-home-');
}

function fakeBin(tools, extra = {}) {
    const dir = tmpDir('install-sh-bin-');
    for (const t of tools) {
        const real = execFileSync('bash', ['-c', `command -v ${t}`], { encoding: 'utf8' }).trim();
        fs.symlinkSync(real, path.join(dir, t));
    }
    for (const [name, body] of Object.entries(extra)) {
        fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    }
    return dir;
}

function dryRun(args, osRelease, extra, script = SCRIPT) {
    const bin = fakeBin(['bash', 'dirname', 'readlink', 'sed', 'sort', 'head', 'uname', 'grep', 'tr', 'id', 'cat'], extra);
    const etc = tmpDir('install-sh-etc-');
    writeFile(etc, 'os-release', osRelease);
    return execFileSync(path.join(bin, 'bash'), [script, '--dry-run', ...args], {
        encoding: 'utf8',
        env: {
            HOME: fakeHome(), PATH: bin, USER: 'tester',
            LAUNCHERS_LAUNCHER_OS_RELEASE: path.join(etc, 'os-release'),
        },
    });
}

test('install.sh --dry-run (Debian, empty machine) — one apt-get install + a user-level Node', () => {
    const out = dryRun([], 'ID=debian\nVERSION_ID="13"\n', { 'apt-get': 'exit 0' });
    const install = out.split('\n').find((l) => l.includes('+ sudo apt-get install -y'));
    assert.ok(install, out);
    for (const pkg of ['libkscreen-bin', 'pulseaudio-utils', 'bluez', 'libglib2.0-bin', 'git', 'curl', 'xz-utils', 'ncat', 'flatpak', 'zstd']) {
        assert.ok(install.split(' ').includes(pkg), `missing ${pkg}: ${install}`);
    }
    assert.ok(!install.includes('nodejs'), 'Node does NOT come from the distro package');
    assert.match(out, /\+ sudo apt-get update/);
    // the engines.node major (package.json)
    const major = require('../../package.json').engines.node.match(/>=\s*(\d+)/)[1];
    assert.match(out, new RegExp(`latest-v${major}\\.x/SHASUMS256\\.txt`));
    assert.match(out, /\+ npm --prefix .* install/);
});

test('install.sh --dry-run --no-autostart — no auto-start chain, even though every question is a yes', () => {
    const withChain = dryRun([], 'ID=debian\n', { 'apt-get': 'exit 0' });
    assert.match(withChain, /\+ systemctl --user enable --now launchers-launcher-watcher\.service/);
    const out = dryRun(['--no-autostart'], 'ID=debian\n', { 'apt-get': 'exit 0' });
    assert.match(out, /auto-start skipped \(--no-autostart\)/);
    assert.doesNotMatch(out, /systemctl|launchers-launcher-watcher\.sh/);
    assert.match(out, /\+ npm --prefix .* install/, 'the rest of the install still runs');
});

test('install.sh --dry-run --no-packages — only prints the missing ones', () => {
    const out = dryRun(['--no-packages'], 'ID=debian\n', { 'apt-get': 'exit 0' });
    assert.match(out, /--no-packages — install them by hand/);
    assert.doesNotMatch(out, /apt-get install/);
});

test('install.sh --dry-run — does not install a package on an unknown distro', () => {
    const out = dryRun([], 'ID=gentoo\n');
    assert.match(out, /distro: gentoo\) — install by hand: .*kscreen-doctor/);
    assert.doesNotMatch(out, /(apt-get|dnf|pacman) install/);
});

test('install.sh --dry-run — a unit whose file changes (a moved folder) is restarted if it runs, after the enable', () => {
    const out = dryRun([], 'ID=debian\n', { 'apt-get': 'exit 0' });
    for (const unit of ['launchers-launcher-watcher.service', 'launchers-launcher-bt-trigger.service']) {
        const enable = out.indexOf(`+ systemctl --user enable --now ${unit}`);
        const restart = out.indexOf(`+ systemctl --user try-restart ${unit}`);
        assert.ok(enable >= 0 && restart > enable, `${unit}: ${out}`);
    }
});

test('install.sh --dry-run — any install folder: the units and the .desktop get the real repo path', () => {
    const out = dryRun([], 'ID=debian\n', { 'apt-get': 'exit 0' });
    assert.match(out, new RegExp(`install folder: ${repoDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    for (const unit of ['launchers-launcher-watcher.service', 'launchers-launcher-bt-trigger.service']) {
        assert.ok(out.includes(`+ sed 's|%h/launchers-launcher|${repoDir}|g' ${repoDir}/systemd/${unit}`), `${unit}: ${out}`);
    }
    assert.ok(out.includes(`+ sed 's|@REPO@|${repoDir}|g'`), out);
});

test('install.sh — refuses an install folder with a space (it would break ExecStart= / sed)', () => {
    const dir = path.join(tmpDir('install-sh-repo-'), 'with space');
    fs.mkdirSync(dir);
    const script = path.join(dir, 'install.sh');
    fs.copyFileSync(SCRIPT, script);
    assert.throws(() => dryRun([], 'ID=debian\n', {}, script), (err) => {
        assert.match(String(err.stderr), /space or a special character/);
        return true;
    });
});

test('systemd units — the default repo path is the one install.sh rewrites', () => {
    const units = path.join(repoDir, 'systemd');
    const watcher = fs.readFileSync(path.join(units, 'launchers-launcher-watcher.service'), 'utf8');
    const trigger = fs.readFileSync(path.join(units, 'launchers-launcher-bt-trigger.service'), 'utf8');
    assert.match(watcher, /^Environment=LAUNCHERS_LAUNCHER_DIR=%h\/launchers-launcher$/m);
    assert.match(trigger, /^ExecStart=%h\/launchers-launcher\/bin\/launchers-launcher-bt-trigger\.sh$/m);
    const watcherSh = fs.readFileSync(path.join(repoDir, 'bin', 'launchers-launcher-watcher.sh'), 'utf8');
    assert.match(watcherSh, /LAUNCHER_DIR="\$\{LAUNCHERS_LAUNCHER_DIR:-\$HOME\/launchers-launcher\}"/);
});
