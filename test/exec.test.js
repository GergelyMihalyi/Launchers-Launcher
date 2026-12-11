'use strict';

// lib/exec.js — `withTimeout` (timing), `sessionEnv`, `logError` / `toLogger`, the counted `execFileAsync` (`getExecStats`).

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { withTimeout, sessionEnv, logError, toLogger, execFileAsync, getExecStats, execCommandKey } = require('../lib/exec.js');

test('withTimeout — the promise fulfills before the timeout', async () => {
    const result = await withTimeout(Promise.resolve('done'), 100, 'test');
    assert.equal(result, 'done');
});

test('withTimeout — the timeout fires before the promise', async () => {
    const neverResolves = new Promise(() => {});
    await assert.rejects(
        withTimeout(neverResolves, 20, 'slow-command'),
        /slow-command timeout/,
    );
});

test('withTimeout — the error of the rejected promise is passed on', async () => {
    await assert.rejects(
        withTimeout(Promise.reject(new Error('command error')), 100, 'test'),
        /command error/,
    );
});

function withEnv(patch, fn) {
    const saved = { ...process.env };
    try {
        for (const [k, v] of Object.entries(patch)) {
            if (v === undefined) delete process.env[k]; else process.env[k] = v;
        }
        fn();
    } finally {
        for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
        Object.assign(process.env, saved);
    }
}

const NO_SESSION = {
    DISPLAY: undefined, WAYLAND_DISPLAY: undefined, XDG_RUNTIME_DIR: undefined, XDG_SESSION_TYPE: undefined,
    XDG_CURRENT_DESKTOP: undefined, XDG_SESSION_DESKTOP: undefined,
};

test('sessionEnv — base: the Wayland trio, from the real env if present', () => {
    withEnv({ ...NO_SESSION, DISPLAY: ':7' }, () => {
        const env = sessionEnv({ platform: 'wayland' });
        assert.equal(env.DISPLAY, ':7', 'the real DISPLAY wins');
        assert.equal(env.WAYLAND_DISPLAY, 'wayland-0', 'the missing one is supplied by the fallback');
        assert.equal(env.XDG_RUNTIME_DIR, `/run/user/${process.getuid()}`, 'from the UID, not hardcoded');
    });
});

test('sessionEnv — base, X11: does NOT supply the nonexistent wayland-0', () => {
    withEnv({ ...NO_SESSION, DISPLAY: ':2' }, () => {
        const env = sessionEnv({ platform: 'x11' });
        assert.equal(env.WAYLAND_DISPLAY, undefined);
        assert.equal(env.DISPLAY, ':2');
    });
});

test('sessionEnv — full, empty env (watcher): the KDE/Wayland profile supplies the missing one', () => {
    withEnv(NO_SESSION, () => {
        const env = sessionEnv({ full: true, platform: 'wayland' });
        assert.equal(env.XDG_SESSION_TYPE, 'wayland');
        assert.equal(env.XDG_CURRENT_DESKTOP, 'KDE');
        assert.equal(env.XDG_SESSION_DESKTOP, 'KDE');
        assert.ok('XAUTHORITY' in env);
    });
});

test('sessionEnv — full: does NOT overwrite the real session env (GNOME on Xorg)', () => {
    withEnv({ ...NO_SESSION, DISPLAY: ':2', XDG_SESSION_TYPE: 'x11', XDG_CURRENT_DESKTOP: 'GNOME', XDG_SESSION_DESKTOP: 'gnome-xorg' }, () => {
        const env = sessionEnv({ full: true, platform: 'x11' });
        assert.equal(env.XDG_SESSION_TYPE, 'x11');
        assert.equal(env.XDG_CURRENT_DESKTOP, 'GNOME');
        assert.equal(env.XDG_SESSION_DESKTOP, 'gnome-xorg');
    });
});

test('sessionEnv — full: missing/meaningless session type → from the platform (not blindly wayland)', () => {
    withEnv({ ...NO_SESSION, XDG_SESSION_TYPE: 'tty' }, () => {
        assert.equal(sessionEnv({ full: true, platform: 'x11' }).XDG_SESSION_TYPE, 'x11');
        assert.equal(sessionEnv({ full: true, platform: 'wayland' }).XDG_SESSION_TYPE, 'wayland');
    });
});

test('logError — `log` called with the "context: message" format', () => {
    const lines = [];
    logError((m) => lines.push(m), 'audio.applyStartupSink', new Error('pactl failed'));
    assert.deepEqual(lines, ['audio.applyStartupSink: pactl failed']);
});

test('logError — if the logger has an .error, through that (ERROR level)', () => {
    const lines = [];
    const log = (m) => lines.push(`info:${m}`);
    log.error = (m) => lines.push(`error:${m}`);
    logError(log, 'ctx', new Error('x'));
    assert.deepEqual(lines, ['error:ctx: x']);
});

test('logError — a non-Error value is accepted too (String fallback)', () => {
    const lines = [];
    logError((m) => lines.push(m), 'ctx', 'raw string error');
    assert.deepEqual(lines, ['ctx: raw string error']);
});

test('logError — with a fake `log` (optional parameter) it is a no-op, does not throw', () => {
    assert.doesNotThrow(() => logError(undefined, 'ctx', new Error('x')));
    assert.doesNotThrow(() => logError(null, 'ctx', new Error('x')));
});

test('toLogger — returns a function unchanged, replaces anything else with a silent no-op', () => {
    const lines = [];
    const log = (m) => lines.push(m);
    assert.equal(toLogger(log), log);
    for (const bad of [undefined, null, 'x', 42, {}]) {
        const emit = toLogger(bad);
        assert.equal(typeof emit, 'function');
        assert.doesNotThrow(() => emit('nothing'));
    }
    assert.deepEqual(lines, []);
});

test('withTimeout — the losing timer is cleared (no live timer left after the race)', async () => {
    const count = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    const before = count();
    await withTimeout(Promise.resolve('ok'), 60000, 'x');
    assert.equal(count(), before);
});

// --- execFileAsync: the counting wrapper behaves exactly like `promisify(execFile)` ---

const rawExecFileAsync = promisify(execFile);
const countOf = (cmd) => (getExecStats().commands.find((c) => c.cmd === cmd) || { count: 0 }).count;
// A rejection's observable fields (the message names the command line, the same for both).
const errShape = (err) => ({
    message: err.message, code: err.code, killed: err.killed, signal: err.signal, stdout: err.stdout, stderr: err.stderr,
    cmd: err.cmd, ctor: err.constructor.name,
});

test('execFileAsync — the same resolved value as promisify(execFile)', async () => {
    const args = ['-e', 'process.stdout.write("out"); process.stderr.write("err")'];
    assert.deepEqual(await execFileAsync(process.execPath, args), await rawExecFileAsync(process.execPath, args));
    assert.deepEqual(await execFileAsync(process.execPath, args), { stdout: 'out', stderr: 'err' });
    // options pass through (encoding: 'buffer')
    const buf = await execFileAsync(process.execPath, ['-e', 'process.stdout.write("x")'], { encoding: 'buffer' });
    assert.ok(Buffer.isBuffer(buf.stdout));
});

test('execFileAsync — the promise carries the `.child` of the promisified execFile', async () => {
    const p = execFileAsync(process.execPath, ['-e', '']);
    assert.ok(p instanceof Promise);
    assert.equal(typeof p.child.pid, 'number');
    assert.equal(typeof p.child.kill, 'function');
    await p;
    assert.equal(p.child.exitCode, 0);
});

test('execFileAsync — a non-zero exit rejects with the same fields (code, stdout, stderr)', async () => {
    const args = ['-e', 'process.stdout.write("o"); process.stderr.write("e"); process.exit(3)'];
    const mine = await execFileAsync(process.execPath, args).then(() => null, (e) => e);
    const raw = await rawExecFileAsync(process.execPath, args).then(() => null, (e) => e);
    assert.ok(mine && raw);
    assert.deepEqual(errShape(mine), errShape(raw));
    assert.equal(mine.code, 3);
    assert.equal(mine.stdout, 'o');
    assert.equal(mine.stderr, 'e');
});

test('execFileAsync — a timeout rejects with killed + SIGTERM, like promisify(execFile)', async () => {
    const args = ['-e', 'setTimeout(() => {}, 10000)'];
    const mine = await execFileAsync(process.execPath, args, { timeout: 50 }).then(() => null, (e) => e);
    const raw = await rawExecFileAsync(process.execPath, args, { timeout: 50 }).then(() => null, (e) => e);
    assert.deepEqual(errShape(mine), errShape(raw));
    assert.equal(mine.killed, true);
    assert.equal(mine.signal, 'SIGTERM');
});

test('execFileAsync — a missing command rejects with ENOENT (and is still counted)', async () => {
    const before = countOf('no-such-command-xyz');
    const err = await execFileAsync('no-such-command-xyz', []).then(() => null, (e) => e);
    assert.equal(err.code, 'ENOENT');
    assert.equal(countOf('no-such-command-xyz'), before + 1);
});

test('getExecStats — every call is counted per command, the total too; sorted by count', async () => {
    const before = getExecStats();
    const node = execCommandKey(process.execPath, ['-e', '']);
    const nodeBefore = countOf(node);
    await execFileAsync(process.execPath, ['-e', '']);
    await execFileAsync(process.execPath, ['-e', '']);
    const after = getExecStats();
    assert.equal(after.total, before.total + 2);
    assert.equal(countOf(node), nodeBefore + 2);
    assert.equal(after.since, before.since);
    const counts = after.commands.map((c) => c.count);
    assert.deepEqual(counts, [...counts].sort((a, b) => b - a));
});

test('execCommandKey — the basename; a multi-tool command with its subcommand word', () => {
    assert.equal(execCommandKey('/usr/bin/ps', ['-eo', 'pid,comm']), 'ps');
    assert.equal(execCommandKey('flatpak', ['ps', '--columns=application']), 'flatpak ps');
    assert.equal(execCommandKey('flatpak', ['info', '--show-runtime', 'org.x.Y']), 'flatpak info');
    assert.equal(execCommandKey('bluetoothctl', ['info', 'AA:BB']), 'bluetoothctl info');
    // an option or a non-word first argument is not a subcommand; other commands never take one
    assert.equal(execCommandKey('git', ['-C', '/repo', 'fetch']), 'git');
    assert.equal(execCommandKey('flatpak', ['--user', 'list']), 'flatpak');
    assert.equal(execCommandKey('which', ['steam']), 'which');
    assert.equal(execCommandKey('pactl', undefined), 'pactl');
});
