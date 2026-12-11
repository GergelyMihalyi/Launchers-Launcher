'use strict';

// lib/launch/launch-force-close.js — the PS + Select step of the launch controller on its own (the flows with a real spawn, the exit
// codes and the return: launch-controller.test.js; the processes: force-close.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLaunchForceClose } = require('../../lib/launch/launch-force-close.js');

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function makeForceClose({ child = { pid: 42, exitCode: null, signalCode: null }, launch = { cmd: 'flatpak', args: ['run', 'org.x.Emu'] }, forceClose } = {}) {
    const calls = [];
    const lines = [];
    let killRequested = false;
    const fc = forceClose === undefined ? {
        terminate: async (o) => { calls.push(['terminate', o]); return { method: 'sigterm', targets: [43] }; },
        forceKill: async (o) => { calls.push(['forceKill', o]); },
    } : forceClose;
    const { forceCloseSession } = createLaunchForceClose({
        current: () => ({ child, launch }),
        onKillRequested: () => { killRequested = true; },
        forceClose: /** @type {any} */ (fc),
        log: (m) => lines.push(m),
        timings: { forceCloseGraceMs: 10 },
    });
    return { forceCloseSession, calls, lines, killRequested: () => killRequested };
}

test('forceCloseSession — terminate with the flatpak id, the kill marked as requested, forceKill after the grace period', async () => {
    const t = makeForceClose();
    assert.deepEqual(await t.forceCloseSession(), { ok: true });
    assert.equal(t.killRequested(), true);
    assert.deepEqual(t.calls, [['terminate', { pid: 42, flatpakId: 'org.x.Emu' }]]);
    assert.deepEqual(await t.forceCloseSession(), { ok: false, reason: 'pending' }, 'a second hold during the grace period');
    await delay(25);
    assert.deepEqual(t.calls[1], ['forceKill', { pid: 42, flatpakId: 'org.x.Emu', targets: [43], childAlive: true }]);
});

test('forceCloseSession — nothing to close: no child, an exited child, Steam, no force-close service', async () => {
    assert.deepEqual(await makeForceClose({ child: null }).forceCloseSession(), { ok: false, reason: 'none' });
    assert.deepEqual(await makeForceClose({ child: { pid: 1, exitCode: 0, signalCode: null } }).forceCloseSession(), { ok: false, reason: 'none' });
    const steam = makeForceClose({ launch: { cmd: 'steam', args: ['steam://rungameid/1'] } });
    assert.deepEqual(await steam.forceCloseSession(), { ok: false, reason: 'steam' });
    assert.equal(steam.killRequested(), false);
    assert.deepEqual(await makeForceClose({ forceClose: null }).forceCloseSession(), { ok: false, reason: 'unavailable' });
});

test('forceCloseSession — a native app: no flatpak id; a terminate error is logged, the hard stop still follows', async () => {
    const t = makeForceClose({
        launch: { cmd: '/usr/bin/emu', args: [] },
        forceClose: {
            terminate: async () => { throw new Error('boom'); },
            forceKill: async (o) => { t.calls.push(['forceKill', o]); },
        },
    });
    assert.deepEqual(await t.forceCloseSession(), { ok: true });
    assert.ok(t.lines.some((l) => /Force close error: boom/.test(l)));
    await delay(25);
    assert.deepEqual(t.calls, [['forceKill', { pid: 42, flatpakId: null, targets: [], childAlive: true }]]);
});

test('forceCloseSession — a second hold while the SIGTERM step still runs (one pad as two evdev nodes): one round only', async () => {
    let release;
    const t = makeForceClose({
        forceClose: {
            terminate: (o) => { t.calls.push(['terminate', o]); return new Promise((r) => { release = () => r({ targets: [43] }); }); },
            forceKill: async (o) => { t.calls.push(['forceKill', o]); },
        },
    });
    const first = t.forceCloseSession();
    assert.deepEqual(await t.forceCloseSession(), { ok: false, reason: 'pending' });
    release();
    assert.deepEqual(await first, { ok: true });
    await delay(25);
    assert.deepEqual(t.calls.map(([c]) => c), ['terminate', 'forceKill']);
    const again = t.forceCloseSession();
    release();
    assert.deepEqual(await again, { ok: true }, 'after the hard stop a new hold works again');
});
