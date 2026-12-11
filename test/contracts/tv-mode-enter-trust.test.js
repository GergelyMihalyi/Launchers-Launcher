'use strict';

// bin/tv-mode-enter.sh — the sidecar's `cmd` lines (bash -lc): only from a trusted sidecar (owned by the user + not writable by
// group/others), with no access to the sidecar's other lines (stdin is /dev/null, the sidecar is read on fd 3) and with a time limit.
// Real script run with a temporary HOME (without `flatpak`/`native` lines there are no side effects; a socket send failure is only
// logged).

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { tmpDir } = require('../helpers/fs.js');

const script = path.join(__dirname, '..', '..', 'bin', 'tv-mode-enter.sh');

function run(mode, lines = (marker) => [`cmd touch ${marker}`], env = {}) {
    const home = tmpDir('tventer-');
    fs.mkdirSync(path.join(home, '.local', 'share'), { recursive: true });
    const marker = path.join(home, 'marker');
    const sidecar = path.join(home, '.local', 'share', 'launchers-launcher-tvmode');
    fs.writeFileSync(sidecar, `${lines(marker).join('\n')}\n`);
    fs.chmodSync(sidecar, mode);
    const res = spawnSync('bash', [script], {
        env: { PATH: process.env.PATH, HOME: home, XDG_RUNTIME_DIR: home, TV_MODE_SETTLE_SEC: '0', ...env },
        encoding: 'utf8', timeout: 20000,
    });
    const log = fs.readFileSync(path.join(home, '.local', 'share', 'launchers-launcher-bt-trigger.log'), 'utf8');
    return { ran: fs.existsSync(marker), log, res };
}

test('0600 sidecar → the cmd line runs', { skip: process.platform === 'win32' }, () => {
    const r = run(0o600);
    assert.ok(r.ran, r.log);
});

test('sidecar writable by others (0666) → the cmd line is skipped', { skip: process.platform === 'win32' }, () => {
    const r = run(0o666);
    assert.ok(!r.ran, 'the cmd ran from a sidecar writable by others');
    assert.match(r.log, /not trusted/);
});

test('a cmd line reading stdin gets EOF — it cannot swallow the sidecar\'s next lines', { skip: process.platform === 'win32' }, () => {
    const r = run(0o600, (marker) => ['cmd read -r x; echo "read:[$x]"', 'cmd cat', `cmd touch ${marker}`]);
    assert.ok(r.ran, r.log);
    assert.match(r.log, /read:\[\]/);
    assert.equal((r.log.match(/cmd OK/g) || []).length, 3, r.log); // `cat` too: EOF at once, no wait
});

test('a hanging cmd line is stopped after the time limit, the next lines and the start still run', { skip: process.platform === 'win32' }, () => {
    const r = run(0o600, (marker) => ['cmd sleep 30', `cmd touch ${marker}`], { TV_MODE_CMD_TIMEOUT: '1' });
    assert.ok(r.ran, r.log);
    assert.match(r.log, /cmd timed out \(1 s\): sleep 30/);
    assert.match(r.log, /watcher socket failed|ncat is missing|launch message sent/);
});
