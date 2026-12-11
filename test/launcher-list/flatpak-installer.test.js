'use strict';

// lib/launcher-list/flatpak-installer.js — one `flatpak install -y` per app, one overall progress, one retry for a network error,
// the batch going on past a failed app; one at a time.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createFlatpakInstaller, installLinePct } = require('../../lib/launcher-list/flatpak-installer.js');
const { FLATPAK_APP_INSTALL_IDLE_MS, FLATPAK_APP_INSTALL_MAX_MS } = require('../../lib/timings.js');

const OK = { code: 0, out: '' };
const NET = { code: 1, out: 'Looking for matches…\nerror: Unable to load summary from remote flathub: Could not resolve host: dl.flathub.org' };

// `results[appId]` = the list of results of its successive runs (the last one repeats); `lines[appId]` = the output it prints.
function fakeFlatpak({ results = {}, lines = {}, remote = OK } = {}) {
    const calls = [];
    const runs = {};
    return {
        calls,
        runFlatpak: async (args, onLine, timeout, signal, opts) => {
            calls.push({ args, timeout, opts });
            if (args[0] === 'remote-add') return remote;
            const appId = args[args.length - 1];
            (lines[appId] || []).forEach((l) => onLine(l));
            const list = results[appId] || [OK];
            const n = runs[appId] = (runs[appId] || 0) + 1;
            return list[Math.min(n, list.length) - 1];
        },
    };
}
const installer = (flatpak, logs = []) => createFlatpakInstaller({ flatpak, log: (m) => logs.push(m), sleep: async () => {} });

test('installLinePct — the op counter makes one overall %; without it the line\'s own', () => {
    assert.equal(installLinePct('Installing 1/2… ████ 50%  1.2 MB/s'), 25);
    assert.equal(installLinePct('Installing 2/2… 100%'), 100);
    assert.equal(installLinePct('Installing 3/4… 0%'), 50);
    assert.equal(installLinePct('Installing…  ██████             40%  3.1 MB/s  00:12'), 40);
    assert.equal(installLinePct('Looking for matches…'), null);
    assert.equal(installLinePct('Installing 2/3…'), null);
    assert.equal(installLinePct('999%'), null);
});

test('install — remote-add, then one `install -y` per app (not --noninteractive: no %), the idle + max limits; progress only rises', async () => {
    const flatpak = fakeFlatpak({ lines: { 'a.b.C': ['Installing 1/2… 50%', 'Installing 1/2… 40%', 'Installing 2/2… 100%'], 'd.e.F': ['Installing… 50%'] } });
    const pcts = [];
    const res = await installer(flatpak).install(['a.b.C', 'd.e.F'], (p) => pcts.push(p));
    assert.deepEqual(res, { ok: true, installed: ['a.b.C', 'd.e.F'], failed: [] });
    assert.equal(flatpak.calls[0].args[0], 'remote-add');
    assert.deepEqual(flatpak.calls.slice(1).map((c) => c.args), [
        ['install', '--user', '-y', 'flathub', 'a.b.C'],
        ['install', '--user', '-y', 'flathub', 'd.e.F'],
    ]);
    assert.equal(flatpak.calls[1].timeout, FLATPAK_APP_INSTALL_MAX_MS);
    assert.deepEqual(flatpak.calls[1].opts, { idleMs: FLATPAK_APP_INSTALL_IDLE_MS });
    // app 1 of 2: 25% (its op 1 at 50%) → 50% (op 2 done); app 2: (100 + 50) / 2
    assert.deepEqual(pcts, [12, 50, 75]);
});

test('install — one failed app does not stop the rest; the result names what got installed and why the other did not', async () => {
    const flatpak = fakeFlatpak({ results: { 'd.e.F': [{ code: 1, out: 'error: Nothing matches d.e.F in remote flathub' }] } });
    const res = await installer(flatpak).install(['a.b.C', 'd.e.F', 'g.h.I']);
    assert.equal(res.ok, false);
    assert.deepEqual(res.installed, ['a.b.C', 'g.h.I']);
    assert.deepEqual(res.failed, [{ appId: 'd.e.F', errorKey: 'err.installNotFound', error: 'Nothing matches d.e.F in remote flathub' }]);
    assert.equal(res.errorKey, 'err.installNotFound');
});

test('install — a network error is retried once (success on the retry → installed)', async () => {
    const logs = [];
    const flatpak = fakeFlatpak({ results: { 'a.b.C': [NET, OK] } });
    const res = await installer(flatpak, logs).install(['a.b.C']);
    assert.deepEqual(res, { ok: true, installed: ['a.b.C'], failed: [] });
    assert.equal(flatpak.calls.filter((c) => c.args[0] === 'install').length, 2);
    assert.ok(logs.some((l) => /retrying once/.test(l)));
});

test('install — a network error twice: no third try, and the rest of the batch is not tried (it would fail the same way)', async () => {
    const flatpak = fakeFlatpak({ results: { 'a.b.C': [NET] } });
    const res = await installer(flatpak).install(['a.b.C', 'd.e.F']);
    assert.equal(flatpak.calls.filter((c) => c.args[0] === 'install').length, 2);
    assert.deepEqual(res.installed, []);
    assert.deepEqual(res.failed.map((f) => [f.appId, f.errorKey]), [['a.b.C', 'err.installNetwork'], ['d.e.F', 'err.installNetwork']]);
});

test('install — remote-add failing: no install is tried, every app gets its reason', async () => {
    const flatpak = fakeFlatpak({ remote: { code: 1, out: 'error: Could not resolve host: dl.flathub.org' } });
    const res = await installer(flatpak).install(['a.b.C', 'd.e.F']);
    assert.equal(flatpak.calls.filter((c) => c.args[0] === 'install').length, 0);
    assert.deepEqual(res.failed.map((f) => f.errorKey), ['err.installNetwork', 'err.installNetwork']);
});

test('install — a stalled / timed-out run: its own reason, no retry; one at a time', async () => {
    const stalled = installer(fakeFlatpak({ results: { 'a.b.C': [{ code: -1, out: 'Installing… 3%', stalled: true }] } }));
    const first = stalled.install(['a.b.C']);
    assert.equal(stalled.isBusy(), true);
    assert.deepEqual(await stalled.install(['d.e.F']),
        { ok: false, installed: [], failed: [], errorKey: 'err.installBusy', error: 'an installation is already running' });
    const res = await first;
    assert.equal(res.errorKey, 'err.installStalled');
    assert.equal(stalled.isBusy(), false);
    const slow = await installer(fakeFlatpak({ results: { 'a.b.C': [{ code: -1, out: '', timedOut: true }] } })).install(['a.b.C']);
    assert.equal(slow.errorKey, 'err.installTimeout');
});

test('install — an unknown error: shown as flatpak wrote it (err.installFailed { error })', async () => {
    const res = await installer(fakeFlatpak({ results: { 'a.b.C': [{ code: 1, out: 'x\nerror: Something odd' }] } })).install(['a.b.C']);
    assert.deepEqual(res.failed, [{ appId: 'a.b.C', errorKey: 'err.installFailed', params: { error: 'Something odd' }, error: 'Something odd' }]);
    assert.deepEqual(res.params, { error: 'Something odd' });
});

test('install — `onApp`: each app\'s own rising % and its outcome (the top bar\'s download chips); a throwing callback breaks nothing', async () => {
    const flatpak = fakeFlatpak({
        lines: { 'a.b.C': ['Installing 1/2… 50%', 'Installing 1/2… 40%', 'Installing 2/2… 100%'] },
        results: { 'd.e.F': [{ code: 1, out: 'error: Something odd' }] },
    });
    const updates = [];
    const res = await installer(flatpak).install(['a.b.C', 'd.e.F', 'g.h.I'], () => {}, (appId, u) => updates.push([appId, u]));
    assert.equal(res.ok, false);
    assert.deepEqual(updates, [
        ['a.b.C', { pct: 25 }], ['a.b.C', { pct: 100 }], ['a.b.C', { ok: true }],
        ['d.e.F', { ok: false }],
        ['g.h.I', { ok: true }],
    ]);
    const thrown = await installer(fakeFlatpak()).install(['a.b.C'], () => {}, () => { throw new Error('ui bug'); });
    assert.equal(thrown.ok, true);
});

test('install — `onApp` on a batch stopped by a network error / a failed remote-add: every app that will not be tried ends failed', async () => {
    const updates = [];
    await installer(fakeFlatpak({ results: { 'a.b.C': [NET] } })).install(['a.b.C', 'd.e.F'], () => {}, (appId, u) => updates.push([appId, u]));
    assert.deepEqual(updates, [['a.b.C', { ok: false }], ['d.e.F', { ok: false }]]);
    updates.length = 0;
    await installer(fakeFlatpak({ remote: NET })).install(['a.b.C', 'd.e.F'], () => {}, (appId, u) => updates.push([appId, u]));
    assert.deepEqual(updates, [['a.b.C', { ok: false }], ['d.e.F', { ok: false }]]);
});
