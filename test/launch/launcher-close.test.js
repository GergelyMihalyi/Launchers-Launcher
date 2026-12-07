'use strict';

// lib/launch/launcher-close.js — closing a running launcher before a launch that needs a fresh instance of it (Heroic + frame generation /
// MangoHud): SIGTERM, wait, then the hard stop.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLauncherClose } = require('../../lib/launch/launcher-close.js');
const { LAUNCHER_CLOSE_GRACE_MS } = require('../../lib/timings.js');

const HEROIC_FLATPAK = { id: 'heroic', name: 'Heroic', cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl'] };
const HEROIC_NATIVE = { id: 'heroic', name: 'Heroic', cmd: 'heroic', args: [] };

/** A fake clock + launcher state: `exitsAfter` = how many polls it keeps running after SIGTERM (Infinity = only the hard stop helps). */
function setup({ running = true, pid = 42, exitsAfter = 1, diesOnKill = true } = {}) {
    let clock = 0;
    let alive = running;
    let polls = null;
    const calls = [];
    const lines = [];
    const forceClose = {
        terminate: async (target) => { calls.push(['terminate', target]); polls = exitsAfter; return { method: 'sigterm', targets: [{ pid: 7, comm: 'heroic' }] }; },
        forceKill: async (target) => { calls.push(['forceKill', target]); if (diesOnKill) alive = false; return 1; },
    };
    const isLauncherRunning = async () => {
        if (alive && polls !== null && polls !== Infinity && polls-- <= 0) alive = false;
        return { running: alive, pid: alive ? pid : null };
    };
    const { closeLauncher } = createLauncherClose({
        isLauncherRunning, log: (m) => lines.push(m), forceClose,
        sleep: async (ms) => { clock += ms; }, now: () => clock,
    });
    return { closeLauncher, calls, lines, clock: () => clock };
}

test('not running → nothing to do', async () => {
    const s = setup({ running: false });
    assert.equal(await s.closeLauncher(HEROIC_FLATPAK), true);
    assert.deepEqual(s.calls, []);
});

test('flatpak: SIGTERM inside the sandbox (by app id), exits in time → no hard stop', async () => {
    const s = setup({ exitsAfter: 2 });
    assert.equal(await s.closeLauncher(HEROIC_FLATPAK), true);
    assert.deepEqual(s.calls, [['terminate', { pid: 42, flatpakId: 'com.heroicgameslauncher.hgl' }]]);
    assert.ok(s.clock() < LAUNCHER_CLOSE_GRACE_MS);
});

test('native: SIGTERM to its pid; still running after the grace period → the hard stop with the step-1 targets', async () => {
    const s = setup({ exitsAfter: Infinity });
    assert.equal(await s.closeLauncher(HEROIC_NATIVE), true);
    assert.deepEqual(s.calls.map((c) => c[0]), ['terminate', 'forceKill']);
    assert.deepEqual(s.calls[1][1], { pid: 42, flatpakId: null, targets: [{ pid: 7, comm: 'heroic' }], childAlive: true });
    assert.ok(s.clock() >= LAUNCHER_CLOSE_GRACE_MS);
});

test('not even the hard stop helps → false + a log line', async () => {
    const s = setup({ exitsAfter: Infinity, diesOnKill: false });
    assert.equal(await s.closeLauncher(HEROIC_FLATPAK), false);
    assert.match(s.lines.join('\n'), /did not close/);
});

test('a native launcher without a known pid cannot be closed; a failing running check counts as "not running"', async () => {
    const s = setup({ pid: null });
    assert.equal(await s.closeLauncher(HEROIC_NATIVE), false);
    const { closeLauncher } = createLauncherClose({ isLauncherRunning: async () => { throw new Error('ps'); }, log: () => {} });
    assert.equal(await closeLauncher(HEROIC_FLATPAK), true);
});
