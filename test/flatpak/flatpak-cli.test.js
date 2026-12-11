'use strict';

// lib/flatpak/flatpak-cli.js — the streaming `runFlatpak` (on a fake child). The `ps`/`list`/`info`/`kill` queries need a live
// `flatpak` binary — not tested (like `cec.js`/`bluetooth.js`); their parsers: flatpak-parse.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { runFlatpak } = require('../../lib/flatpak/flatpak-cli.js');

test('runFlatpak — an already aborted signal resolves at once with aborted, without spawning', async () => {
    const ac = new AbortController();
    ac.abort();
    const res = await runFlatpak(['--version'], null, 5000, ac.signal);
    assert.equal(res.aborted, true);
    assert.equal(res.code, -1);
});

// A fake `flatpak` child for runFlatpak: `emit(text)` prints on stdout, `close(code)` exits; `killed` records the kill signal.
function fakeChild() {
    const { EventEmitter } = require('node:events');
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), killed: null });
    child.kill = (sig) => { child.killed = sig; };
    return child;
}

test('runFlatpak — idleMs: a run that keeps printing goes on; silence for idleMs → SIGKILL + stalled (not timedOut)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const child = fakeChild();
    const lines = [];
    const pending = runFlatpak(['install', 'x'], (s) => lines.push(s), 60000, undefined, { idleMs: 1000, spawn: () => child });
    t.mock.timers.tick(900);
    child.stdout.emit('data', 'Installing… ██   40%\n');
    t.mock.timers.tick(900); // 1.8 s since the start, but only 0.9 s since the last line
    assert.equal(child.killed, null);
    t.mock.timers.tick(200);
    const res = await pending;
    assert.equal(child.killed, 'SIGKILL');
    assert.equal(res.stalled, true);
    assert.equal(res.timedOut, undefined);
    assert.equal(res.code, -1);
    assert.deepEqual(lines, ['Installing… ██   40%']);
});

test('runFlatpak — onLine gets whole lines: a line split across chunks is joined, a \\r redraw ends one, each stream keeps its own tail', async () => {
    const child = fakeChild();
    const lines = [];
    const pending = runFlatpak(['install', 'x'], (s) => lines.push(s), 60000, undefined, { spawn: () => child });
    child.stdout.emit('data', 'Installing 2/');
    child.stderr.emit('data', 'Warning: some');
    child.stdout.emit('data', '3… 40%\rInstalling 2/3… 55%\r');
    child.stderr.emit('data', 'thing\n');
    child.stdout.emit('data', 'Installation complete.');
    child.emit('close', 0);
    await pending;
    assert.deepEqual(lines, ['Installing 2/3… 40%', 'Installing 2/3… 55%', 'Warning: something', 'Installation complete.']);
});

test('runFlatpak — the output is kept as its tail (a long -y install prints a progress line several times a second)', async () => {
    const child = fakeChild();
    const pending = runFlatpak(['install', 'x'], null, 60000, undefined, { spawn: () => child });
    for (let i = 0; i < 2000; i++) child.stdout.emit('data', `Installing 1/2… ${'█'.repeat(20)} ${i % 100}%  1.2 MB/s\n`);
    child.stderr.emit('data', 'error: Failed to install app/a.b.C/x86_64/stable: boom\n');
    child.emit('close', 1);
    const res = await pending;
    assert.ok(res.out.length <= 64 * 1024, `${res.out.length}`);
    assert.match(res.out, /boom$/);
    assert.equal(res.code, 1);
});
