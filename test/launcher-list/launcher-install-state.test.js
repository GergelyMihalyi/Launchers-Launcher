'use strict';

// lib/launcher-list/launcher-install-state.js — is the program of an added launcher still on the machine.

const test = require('node:test');
const assert = require('node:assert/strict');
const { installProbeOf, createProbeRound, createLauncherInstallState } = require('../../lib/launcher-list/launcher-install-state.js');

const STEAM = { id: 'steam', cmd: 'steam', args: [] };
const DOLPHIN = { id: 'dolphin', cmd: 'flatpak', args: ['run', 'org.DolphinEmu.dolphin-emu'] };

// The state over a mutable launcher list; `answers` = probe key → true/false/null (missing key = true), every probe is recorded.
function makeState({ launchers = [STEAM, DOLPHIN], answers = {}, now = () => 0, recheckMs = 60000 } = {}) {
    const env = { launchers, answers, probes: [], sent: [], logs: [] };
    const state = createLauncherInstallState({
        getLaunchers: () => env.launchers,
        sendToRenderer: (channel, payload) => env.sent.push({ channel, payload }),
        launchersPayload: () => state.decorate(env.launchers),
        log: (msg) => env.logs.push(msg),
        newProbeRound: () => async (p) => {
            const key = p.kind === 'flatpak' ? `flatpak:${p.appId}` : `cmd:${p.cmd}`;
            env.probes.push(key);
            const a = env.answers[key];
            if (a instanceof Error) throw a;
            return a === undefined ? true : a;
        },
        now,
        recheckMs,
    });
    return { state, env };
}

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const missingIds = (list) => list.filter((l) => l.missing).map((l) => l.id);

test('installProbeOf — the flatpak app id, or the command / path; nothing for an unrecognisable call', () => {
    assert.deepEqual(installProbeOf(DOLPHIN), { kind: 'flatpak', appId: 'org.DolphinEmu.dolphin-emu' });
    assert.deepEqual(installProbeOf(STEAM), { kind: 'command', cmd: 'steam' });
    assert.deepEqual(installProbeOf({ cmd: '/home/u/Applications/Ryujinx.AppImage', args: [] }),
        { kind: 'command', cmd: '/home/u/Applications/Ryujinx.AppImage' });
    assert.equal(installProbeOf({ cmd: 'flatpak', args: ['list'] }), null);
    assert.equal(installProbeOf({ cmd: 'flatpak', args: ['run', '--command=sh', 'org.x.Y'] }), null);
    assert.equal(installProbeOf({ cmd: '  ', args: [] }), null);
    assert.equal(installProbeOf(null), null);
});

test('createProbeRound — every flatpak of a round from ONE list query; an unknown list never marks a launcher', async () => {
    let listCalls = 0;
    const looked = [];
    const resolve = (cmd) => { looked.push(cmd); return cmd === 'steam' ? '/usr/bin/steam' : null; };
    const round = createProbeRound({ resolve, flatpakApps: async () => { listCalls++; return new Set(['org.a.B', 'org.c.D']); } });
    assert.deepEqual(await Promise.all([
        round({ kind: 'flatpak', appId: 'org.a.B' }),
        round({ kind: 'flatpak', appId: 'org.x.Gone' }),
        round({ kind: 'flatpak', appId: 'org.c.D' }),
        round({ kind: 'command', cmd: 'steam' }),
        round({ kind: 'command', cmd: 'gone' }),
    ]), [true, false, true, true, false]);
    assert.equal(listCalls, 1, 'one flatpak list per round');
    assert.deepEqual(looked, ['steam', 'gone'], 'a command by a PATH lookup; no per-app flatpak info');
    // A new round queries again (a removed flatpak is seen at the next return).
    const round2 = createProbeRound({ resolve, flatpakApps: async () => { listCalls++; return new Set(); } });
    assert.equal(await round2({ kind: 'flatpak', appId: 'org.a.B' }), false);
    assert.equal(listCalls, 2);
    // The list is not known (error / drift → null, or a rejection) → unknown, never "missing".
    assert.equal(await createProbeRound({ resolve, flatpakApps: async () => null })({ kind: 'flatpak', appId: 'org.a.B' }), null);
    assert.equal(await createProbeRound({ resolve, flatpakApps: async () => { throw new Error('x'); } })({ kind: 'flatpak', appId: 'a.b.C' }), null);
});

test('decorate — an unchecked launcher starts its check; a sure "not there" pushes running-changed once, then carries missing: true', async () => {
    const { state, env } = makeState({ answers: { 'flatpak:org.DolphinEmu.dolphin-emu': false } });
    assert.deepEqual(missingIds(state.decorate(env.launchers)), [], 'nothing known yet');
    await flush();
    assert.deepEqual(env.probes.sort(), ['cmd:steam', 'flatpak:org.DolphinEmu.dolphin-emu']);
    assert.equal(env.sent.length, 1);
    assert.equal(env.sent[0].channel, 'running-changed');
    assert.deepEqual(missingIds(env.sent[0].payload), ['dolphin']);
    assert.deepEqual(missingIds(state.decorate(env.launchers)), ['dolphin']);
    await flush();
    assert.equal(env.probes.length, 2, 'a known target is not checked again');
    assert.equal(env.sent.length, 1);
    assert.ok(env.logs.some((m) => /not installed: flatpak org\.DolphinEmu/.test(m)), env.logs.join('\n'));
});

test('everything installed / unknown → no push, no missing (an unknown answer never marks a launcher)', async () => {
    const { state, env } = makeState({ answers: { 'cmd:steam': null, 'flatpak:org.DolphinEmu.dolphin-emu': new Error('boom') } });
    state.decorate(env.launchers);
    await flush();
    assert.equal(env.sent.length, 0);
    assert.deepEqual(missingIds(state.decorate(env.launchers)), []);
});

test('the same target is checked once even when asked twice at the same time', async () => {
    const { state, env } = makeState();
    state.decorate(env.launchers);
    state.decorate(env.launchers);
    await state.refresh();
    await flush();
    assert.deepEqual(env.probes.sort(), ['cmd:steam', 'flatpak:org.DolphinEmu.dolphin-emu']);
});

test('refreshIfStale — a full recheck at most once per recheckMs; a program removed meanwhile is found', async () => {
    let t = 0;
    const { state, env } = makeState({ now: () => t, recheckMs: 60000 });
    state.decorate(env.launchers);
    state.refreshIfStale();
    await flush();
    assert.equal(env.probes.length, 2);
    env.answers['cmd:steam'] = false; // removed from the desktop
    t = 30000;
    state.refreshIfStale();
    await flush();
    assert.equal(env.probes.length, 2, 'within the interval: no check');
    t = 61000;
    state.refreshIfStale();
    await flush();
    assert.equal(env.probes.length, 4, 'every target again');
    assert.deepEqual(missingIds(env.sent.at(-1).payload), ['steam']);
});

test('recheckTarget — a failed launch checks only that program; reinstalled → the mark goes', async () => {
    const { state, env } = makeState({ answers: { 'cmd:steam': false } });
    await state.refresh();
    state.decorate(env.launchers);
    env.probes.length = 0;
    env.answers['cmd:steam'] = true;
    state.recheckTarget('steam', ['-gamepadui', 'steam://rungameid/1']);
    await flush();
    assert.deepEqual(env.probes, ['cmd:steam']);
    assert.deepEqual(missingIds(env.sent.at(-1).payload), []);
    state.recheckTarget('flatpak', ['run', 'org.unknown.App']); // no added launcher runs it
    await flush();
    assert.deepEqual(env.probes, ['cmd:steam']);
});

test('a variant switch (a new command) is a new target: checked on the next payload', async () => {
    const { state, env } = makeState({ launchers: [DOLPHIN], answers: { 'cmd:dolphin-emu': false } });
    await state.refresh();
    state.decorate(env.launchers);
    env.launchers = [{ ...DOLPHIN, cmd: 'dolphin-emu', args: [] }];
    assert.deepEqual(missingIds(state.decorate(env.launchers)), []);
    await flush();
    assert.ok(env.probes.includes('cmd:dolphin-emu'));
    assert.deepEqual(missingIds(env.sent.at(-1).payload), ['dolphin']);
});
