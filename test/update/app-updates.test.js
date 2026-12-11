'use strict';

// lib/update/app-updates.js — the background update of the added launchers: target selection per installation, the due check, and
// the run with fake flatpak / native updaters (no real `flatpak`, no network).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppUpdater, flatpakTargets, installationArgs, isDue } = require('../../lib/update/app-updates.js');

const L = (id, cmd, args = [], name = id) => ({ id, name, cmd, args });
const FP = (id, appId, name) => L(id, 'flatpak', ['run', appId], name);

test('flatpakTargets — only the added flatpak launchers, grouped by installation; not installed / native ones are left out', () => {
    const launchers = [
        FP('pcsx2', 'net.pcsx2.PCSX2', 'PCSX2'), FP('retroarch', 'org.libretro.RetroArch', 'RetroArch'),
        FP('gone', 'org.example.Gone'), L('rpcs3', 'rpcs3'), L('steam', 'steam'),
    ];
    const installed = [
        { appId: 'net.pcsx2.PCSX2', installation: 'user', version: '1' },
        { appId: 'org.libretro.RetroArch', installation: 'system', version: '2' },
        { appId: 'com.google.Chrome', installation: 'system', version: '3' }, // not added → never updated
    ];
    const g = flatpakTargets(launchers, installed);
    assert.deepEqual([...g.keys()].sort(), ['system', 'user']);
    assert.deepEqual(g.get('user'), [{ appId: 'net.pcsx2.PCSX2', name: 'PCSX2', id: 'pcsx2' }]);
    assert.deepEqual(g.get('system'), [{ appId: 'org.libretro.RetroArch', name: 'RetroArch', id: 'retroarch' }]);
});

test('installationArgs — user / system / a named installation', () => {
    assert.deepEqual(installationArgs('user'), ['--user']);
    assert.deepEqual(installationArgs('system'), ['--system']);
    assert.deepEqual(installationArgs('extra'), ['--installation=extra']);
});

test('isDue — never ran / interval passed / clock went back', () => {
    assert.equal(isDue(undefined, 1000, 100), true);
    assert.equal(isDue(950, 1000, 100), false);
    assert.equal(isDue(900, 1000, 100), true);
    assert.equal(isDue(2000, 1000, 100), true);
});

function makeUpdater(over = {}) {
    let saved = over.state || null;
    const calls = [];
    const pushes = [];
    let versions = over.versions || [
        { appId: 'net.pcsx2.PCSX2', installation: 'user', version: 'v1' },
        { appId: 'org.libretro.RetroArch', installation: 'system', version: '1.22' },
    ];
    const log = Object.assign(() => {}, { warn: () => {}, error: () => {} });
    const updater = createAppUpdater({
        log,
        getLaunchers: () => over.launchers || [FP('pcsx2', 'net.pcsx2.PCSX2', 'PCSX2'), FP('retroarch', 'org.libretro.RetroArch', 'RetroArch'), L('rpcs3', 'rpcs3', [], 'RPCS3')],
        isBusy: over.isBusy || (() => false),
        isEnabled: over.isEnabled || (() => true),
        readState: () => saved,
        writeState: (s) => { saved = s; },
        onChange: (s) => pushes.push(s),
        isLauncherRunning: async () => false,
        flatpak: {
            listVersions: async () => versions,
            run: over.run || (async (args) => {
                calls.push(args);
                if (args.includes('--user')) versions = versions.map((v) => (v.appId === 'net.pcsx2.PCSX2' ? { ...v, version: 'v2' } : v));
                return { code: 0, out: '' };
            }),
        },
        nativeUpdaters: over.nativeUpdaters || { rpcs3: () => ({ run: async () => ({ status: 'updated', from: 'a', to: 'b' }) }) },
        now: () => 10 * 3600000 * 24,
        ...(over.downloads ? { downloads: over.downloads } : {}),
    });
    return { updater, calls, pushes, state: () => saved };
}

test('runOnce — flatpak per installation + the native updater; the result is stored and pushed', async () => {
    const { updater, calls, pushes, state } = makeUpdater();
    assert.equal(await updater.runOnce(), true);
    assert.deepEqual(calls.map((a) => a.join(' ')).sort(), [
        'update -y --noninteractive --system org.libretro.RetroArch',
        'update -y --noninteractive --user net.pcsx2.PCSX2',
    ]);
    const items = state().items;
    assert.deepEqual(items.find((i) => i.id === 'net.pcsx2.PCSX2'), { id: 'net.pcsx2.PCSX2', name: 'PCSX2', status: 'updated', from: 'v1', to: 'v2' });
    assert.equal(items.find((i) => i.id === 'org.libretro.RetroArch').status, 'up-to-date');
    assert.deepEqual(items.find((i) => i.id === 'rpcs3'), { id: 'rpcs3', name: 'RPCS3', status: 'updated', from: 'a', to: 'b' });
    assert.ok(Number.isFinite(state().lastRunAt));
    assert.equal(pushes[0].running, true);
    assert.equal(pushes.at(-1).justFinished, true);
});

test('runOnce — not due / disabled / busy: does not run; manual ignores due + disabled but not busy', async () => {
    const now = 10 * 3600000 * 24;
    const recent = { lastRunAt: now - 3600000, items: [] };
    assert.equal(await makeUpdater({ state: recent }).updater.runOnce(), false);
    assert.equal(await makeUpdater({ isEnabled: () => false }).updater.runOnce(), false);
    assert.equal(await makeUpdater({ isBusy: () => true }).updater.runOnce({ manual: true }), false);
    const m = makeUpdater({ state: recent, isEnabled: () => false });
    assert.equal(await m.updater.runOnce({ manual: true }), true);
    assert.equal(m.pushes.at(-1).manual, true);
});

test('runOnce — a failing flatpak installation marks its apps failed, the others still run', async () => {
    const { updater, state } = makeUpdater({
        run: async (args) => (args.includes('--system') ? { code: 1, out: 'error: Unable to load summary from remote flathub' } : { code: 0, out: '' }),
    });
    await updater.runOnce();
    const ra = state().items.find((i) => i.id === 'org.libretro.RetroArch');
    assert.equal(ra.status, 'failed');
    assert.match(ra.reason, /Unable to load summary/);
    assert.equal(state().items.find((i) => i.id === 'net.pcsx2.PCSX2').status, 'up-to-date');
});

test('cancel — a session start aborts the run: lastRunAt is NOT written (retried later), the status says cancelled', async () => {
    let release;
    const { updater, state, pushes } = makeUpdater({
        run: (args, onLine, timeoutMs, signal) => new Promise((resolve) => {
            release = resolve;
            signal.addEventListener('abort', () => resolve({ code: -1, out: '', aborted: true }));
        }),
    });
    const p = updater.runOnce();
    await new Promise((r) => setImmediate(r));
    assert.equal(updater.status().running, true);
    updater.cancel();
    await p;
    assert.equal(state(), null);
    assert.equal(updater.status().cancelled, true);
    assert.equal(pushes.at(-1).justFinished, false);
    assert.equal(typeof release, 'function');
});

test('runOnce — a native updater is only used for a NATIVE launcher (a flatpak RPCS3 goes through flatpak)', async () => {
    let nativeCalls = 0;
    const { updater } = makeUpdater({
        launchers: [FP('rpcs3', 'net.rpcs3.RPCS3')],
        versions: [{ appId: 'net.rpcs3.RPCS3', installation: 'user', version: '1' }],
        nativeUpdaters: { rpcs3: () => ({ run: async () => { nativeCalls++; return { status: 'updated' }; } }) },
    });
    await updater.runOnce();
    assert.equal(nativeCalls, 0);
});

// --- The top bar's download chips (lib/ipc/downloads-ipc.js) ---

function fakeDownloads() {
    const events = [];
    return {
        events,
        begin: (id, kind) => {
            events.push([id, 'begin', kind]);
            return { progress: (pct) => events.push([id, 'progress', pct]), end: (ok) => events.push([id, 'end', ok]) };
        },
    };
}

test('runOnce — a flatpak update group\'s launchers each get an update job while it runs (ok / failed by the exit code)', async () => {
    const downloads = fakeDownloads();
    const { updater } = makeUpdater({
        downloads,
        run: async (args) => (args.includes('--system') ? { code: 1, out: 'error: x' } : { code: 0, out: '' }),
        nativeUpdaters: { rpcs3: () => ({ run: async () => ({ status: 'up-to-date', to: 'b' }) }) },
    });
    await updater.runOnce();
    const ev = downloads.events;
    assert.deepEqual(ev.filter((e) => e[0] === 'pcsx2'), [['pcsx2', 'begin', 'update'], ['pcsx2', 'end', true]]);
    assert.deepEqual(ev.filter((e) => e[0] === 'retroarch'), [['retroarch', 'begin', 'update'], ['retroarch', 'end', false]]);
    assert.deepEqual(ev.filter((e) => e[0] === 'rpcs3'), [], 'a native updater that downloaded nothing shows nothing');
});

test('runOnce — a native updater\'s job starts with its download (its %), and ends by its status', async () => {
    const downloads = fakeDownloads();
    const { updater } = makeUpdater({
        downloads,
        launchers: [L('rpcs3', 'rpcs3', [], 'RPCS3')],
        nativeUpdaters: { rpcs3: () => ({ run: async ({ onProgress }) => { onProgress(10); onProgress(80); return { status: 'failed', reason: 'sha256 mismatch' }; } }) },
    });
    await updater.runOnce();
    assert.deepEqual(downloads.events, [['rpcs3', 'begin', 'update'], ['rpcs3', 'progress', 10], ['rpcs3', 'progress', 80], ['rpcs3', 'end', false]]);
});
