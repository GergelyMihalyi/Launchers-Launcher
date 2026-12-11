'use strict';

// The bin/ scripts' own logs stay bounded: the BT trigger, the watcher, tv-mode-enter (which writes into the BT trigger's log) and the
// menu icon's show script (which writes into the watcher's) all move the file to `.1` above the same LOG_MAX before appending. The watcher's rotation runs extracted from the script; tv-mode-enter
// runs for real with a temporary HOME (no sidecar → it closes nothing; the socket send fails and is only logged).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { tmpDir } = require('../helpers/fs.js');

const bin = path.join(__dirname, '..', '..', 'bin');
const read = (name) => fs.readFileSync(path.join(bin, name), 'utf8');
const LOG_MAX = 1024 * 1024;
const SCRIPTS = {
    'launchers-launcher-bt-trigger.sh': 'LOG',
    'launchers-launcher-show.sh': 'LOG',
    'launchers-launcher-watcher.sh': 'LAUNCHER_LOG',
    'tv-mode-enter.sh': 'LOG',
};

test('every script logging to its own file caps it the same way (1 MiB, one `.1` backup)', () => {
    for (const [name, v] of Object.entries(SCRIPTS)) {
        const src = read(name);
        assert.match(src, /^LOG_MAX=\$\(\(1024 \* 1024\)\)$/m, `${name}: LOG_MAX`);
        assert.ok(src.includes(`[ "$(stat -c%s "$${v}" 2>/dev/null || echo 0)" -gt "$LOG_MAX" ]`), `${name}: the size check`);
        assert.ok(src.includes(`mv -f "$${v}" "$${v}.1"`), `${name}: the rotation`);
    }
});

test('tv-mode-enter writes the BT trigger\'s log', () => {
    const logOf = (name) => /^LOG="([^"]+)"$/m.exec(read(name))[1];
    assert.equal(logOf('tv-mode-enter.sh'), logOf('launchers-launcher-bt-trigger.sh'));
});

test('the show script writes the watcher\'s log', () => {
    const watcherLog = /^LAUNCHER_LOG="([^"]+)"$/m.exec(read('launchers-launcher-watcher.sh'))[1];
    assert.equal(/^LOG="([^"]+)"$/m.exec(read('launchers-launcher-show.sh'))[1], watcherLog);
});

test('the watcher: log() rotates an oversized log before appending', { skip: process.platform === 'win32' }, () => {
    const src = read('launchers-launcher-watcher.sh');
    const fn = (name) => {
        // a one-liner first (`log() { …; }`), else up to the closing `}` line
        const m = new RegExp(`^${name}\\(\\) \\{.*\\}$|^${name}\\(\\) \\{[\\s\\S]*?^\\}$`, 'm').exec(src);
        assert.ok(m, `${name}() not found`);
        return m[0];
    };
    const dir = tmpDir('gl-logcap-');
    const file = path.join(dir, 'watcher.log');
    fs.writeFileSync(file, 'x'.repeat(LOG_MAX + 1));
    const script = [`LAUNCHER_LOG='${file}'`, `LOG_MAX=${LOG_MAX}`, fn('rotate_log'), fn('log'), 'log "one"', 'log "two"'].join('\n');
    const res = spawnSync('bash', ['-c', script], { encoding: 'utf8', timeout: 10000 });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(fs.statSync(`${file}.1`).size, LOG_MAX + 1);
    assert.match(fs.readFileSync(file, 'utf8'), /^\[.*\] one\n\[.*\] two\n$/);
});

test('tv-mode-enter: an oversized BT-trigger log moves to `.1`, the run starts a fresh one', { skip: process.platform === 'win32' }, () => {
    const home = tmpDir('gl-logcap-home-');
    const share = path.join(home, '.local', 'share');
    fs.mkdirSync(share, { recursive: true });
    const log = path.join(share, 'launchers-launcher-bt-trigger.log');
    fs.writeFileSync(log, 'x'.repeat(LOG_MAX + 1));
    const res = spawnSync('bash', [path.join(bin, 'tv-mode-enter.sh')], {
        env: { PATH: process.env.PATH, HOME: home, XDG_RUNTIME_DIR: home },
        encoding: 'utf8', timeout: 20000,
    });
    assert.equal(res.error, undefined);
    assert.equal(fs.statSync(`${log}.1`).size, LOG_MAX + 1);
    const fresh = fs.readFileSync(log, 'utf8');
    assert.ok(fresh.length < 4096, `the fresh log: ${fresh.length} bytes`);
    assert.match(fresh, /tv-mode-enter: entering/);
});
