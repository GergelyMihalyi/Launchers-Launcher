'use strict';

// lib/ipc/flatpak-install-ipc.js — the in-app Flathub install (`install-flatpak` / `install-flatpaks`). Fake `deps` of the
// launcher-list IPC modules (test/helpers/launcher-list-deps.js); the success branch adds through the REAL `addLauncher` of
// lib/ipc/launcher-manage-ipc.js, as lib/ipc/ipc-groups.js wires it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createFlatpakInstallHandlers } = require('../../lib/ipc/flatpak-install-ipc.js');
const { createLauncherManageHandlers } = require('../../lib/ipc/launcher-manage-ipc.js');
const { fakeDeps } = require('../helpers/launcher-list-deps.js');

/** The install handlers over `deps`, adding through launcher-manage's `addLauncher` (built when called: `deps.downloads` may be set late). */
function installHandlers(deps) {
    return createFlatpakInstallHandlers({ ...deps, addLauncher: createLauncherManageHandlers(deps).addLauncher });
}

test('createFlatpakInstallHandlers — a missing `addLauncher` throws at construction', () => {
    assert.throws(() => createFlatpakInstallHandlers(fakeDeps()), /createFlatpakInstallHandlers: missing deps: addLauncher/);
});

test('installFlatpak — unknown catalog entry / one without flathubId: immediate error', async () => {
    const deps = fakeDeps();
    const handlers = installHandlers(deps);
    await handlers.installFlatpak({ id: 'steam' }); // the `steam` entry has no flathubId
    assert.equal(deps.sent.length, 1);
    assert.equal(deps.sent[0].channel, 'flatpak-install-done');
    assert.equal(deps.sent[0].payload.ok, false);
});

test('installFlatpak — success: remote-add + install, calls addLauncher, sends progress lines', async () => {
    const deps = fakeDeps();
    deps.flatpak.runFlatpak = async (args, onLine) => {
        if (args[0] === 'install' && onLine) {
            onLine('something 40% something');
            onLine('something 90% something');
        }
        return { code: 0, out: '' };
    };
    const handlers = installHandlers(deps);
    await handlers.installFlatpak({ id: 'heroic' });
    assert.deepEqual(deps.customLaunchers.map((l) => l.id), ['heroic']); // addLauncher ran
    const progress = deps.sent.filter((s) => s.channel === 'flatpak-install-progress').map((s) => s.payload.pct);
    assert.deepEqual(progress, [40, 90]);
    const done = deps.sent.find((s) => s.channel === 'flatpak-install-done');
    assert.equal(done.payload.ok, true);
});

test('installFlatpak — an ALREADY added launcher (its program was removed): no second entry, afterFlatpakInstall rechecks it', async () => {
    const after = [];
    const deps = fakeDeps({ afterFlatpakInstall: async (id) => { after.push(id); } });
    const heroic = { id: 'heroic', name: 'Heroic', cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl'], custom: true };
    deps.customLaunchers.push(heroic);
    deps.seedRaw([heroic]);
    const handlers = installHandlers(deps);
    await handlers.installFlatpak({ id: 'heroic' });
    assert.deepEqual(after, ['heroic']);
    assert.deepEqual(deps.customLaunchers.map((l) => l.id), ['heroic']);
    assert.equal(deps.sent.filter((s) => s.channel === 'launchers-changed').length, 0, 'no "order saved" push');
    assert.equal(deps.sent.find((s) => s.channel === 'flatpak-install-done').payload.ok, true);
});

test('installFlatpak — failed exit code: the reason as an i18n key (+ flatpak\'s line for the log), the launcher is not added', async () => {
    const deps = fakeDeps();
    deps.flatpak.runFlatpak = async (args) => (args[0] === 'install'
        ? { code: 1, out: 'error: Not enough disk space to complete this operation' } : { code: 0, out: '' });
    const handlers = installHandlers(deps);
    await handlers.installFlatpak({ id: 'heroic' });
    const done = deps.sent.find((s) => s.channel === 'flatpak-install-done');
    assert.deepEqual(done.payload, {
        ok: false, id: 'heroic', errorKey: 'err.installNoSpace', error: 'Not enough disk space to complete this operation',
    });
    assert.equal(deps.customLaunchers.length, 0); // addLauncher did NOT run
});

test('installFlatpak — only one install runs at a time, the second immediately gets an "already running" error', async () => {
    const deps = fakeDeps();
    const handlers = installHandlers(deps);
    const first = handlers.installFlatpak({ id: 'heroic' }); // starts, not awaited
    await handlers.installFlatpak({ id: 'heroic' }); // sees it synchronously: flatpakInstallInFlight=true
    await first;
    const done = deps.sent.filter((s) => s.channel === 'flatpak-install-done');
    assert.ok(done.some((s) => s.payload.ok === false && /already running/.test(s.payload.error)));
    assert.ok(done.some((s) => s.payload.ok === true));
});

test('installFlatpaks — the wizard\'s batch: app by app, pushes carry `ids`, the launchers are NOT added here (finish-setup does)', async () => {
    const deps = fakeDeps();
    const runs = [];
    deps.flatpak.runFlatpak = async (args, onLine) => {
        runs.push(args);
        if (args[0] === 'install' && onLine) onLine('Installing 1/1… 60%');
        return { code: 0, out: '' };
    };
    const handlers = installHandlers(deps);
    await handlers.installFlatpaks({ ids: ['heroic', 'steam', 'nope'] }); // steam: no flathubId
    assert.deepEqual(runs[1].slice(-1), [deps.launcherCatalog.find((e) => e.id === 'heroic').flathubId]);
    assert.deepEqual(deps.customLaunchers, []);
    const progress = deps.sent.find((s) => s.channel === 'flatpak-install-progress');
    assert.deepEqual(progress.payload, { ids: ['heroic'], pct: 60 });
    const done = deps.sent.find((s) => s.channel === 'flatpak-install-done');
    assert.deepEqual(done.payload, { ok: true, ids: ['heroic'], installed: ['heroic'], failed: [] });
});

test('installFlatpaks — one emulator failing: the others still install; done names both sides by catalog id', async () => {
    const deps = fakeDeps();
    deps.launcherCatalog.push({ id: 'dolphin', name: 'Dolphin', cmd: 'flatpak', args: ['run', 'org.DolphinEmu.dolphin-emu'], flathubId: 'org.DolphinEmu.dolphin-emu' });
    const flathubOf = (id) => deps.launcherCatalog.find((e) => e.id === id).flathubId;
    const two = ['heroic', 'dolphin'];
    deps.flatpak.runFlatpak = async (args) => (args[0] === 'install' && args[args.length - 1] === flathubOf(two[0])
        ? { code: 1, out: `error: Nothing matches ${flathubOf(two[0])} in remote flathub` } : { code: 0, out: '' });
    await installHandlers(deps).installFlatpaks({ ids: two });
    const done = deps.sent.find((s) => s.channel === 'flatpak-install-done').payload;
    assert.equal(done.ok, false);
    assert.deepEqual(done.installed, [two[1]]);
    assert.deepEqual(done.failed.map((f) => [f.id, f.errorKey]), [[two[0], 'err.installNotFound']]);
    assert.equal(done.errorKey, 'err.installNotFound');
});

test('installFlatpaks — nothing installable → an immediate error, no flatpak call', async () => {
    const deps = fakeDeps();
    let ran = false;
    deps.flatpak.runFlatpak = async () => { ran = true; return { code: 0, out: '' }; };
    await installHandlers(deps).installFlatpaks({ ids: ['steam'] });
    assert.equal(ran, false);
    assert.deepEqual(deps.sent[0].payload, { ok: false, ids: [], error: 'unknown catalog entry' });
});

// --- The top bar's download chips (lib/ipc/downloads-ipc.js): one install job per launcher ---

function fakeDownloads() {
    const events = [];
    return {
        events,
        begin: (id, kind, opts) => {
            events.push([id, 'begin', kind, opts && opts.pct]);
            return { progress: (pct) => events.push([id, 'progress', pct]), end: (ok) => events.push([id, 'end', ok]) };
        },
    };
}

test('installFlatpaks — every launcher gets its own job at 0 %, its own % and outcome; the not-tried ones end failed', async () => {
    const deps = fakeDeps();
    deps.launcherCatalog.push({ id: 'dolphin', name: 'Dolphin', cmd: 'flatpak', args: ['run', 'org.DolphinEmu.dolphin-emu'], flathubId: 'org.DolphinEmu.dolphin-emu' });
    deps.downloads = fakeDownloads();
    deps.flatpak.runFlatpak = async (args, onLine) => {
        if (args[0] !== 'install') return { code: 0, out: '' };
        if (args[args.length - 1] === 'org.DolphinEmu.dolphin-emu') {
            return { code: 1, out: 'error: Nothing matches org.DolphinEmu.dolphin-emu in remote flathub' };
        }
        onLine('Installing 1/1… 60%');
        return { code: 0, out: '' };
    };
    await installHandlers(deps).installFlatpaks({ ids: ['heroic', 'dolphin'] });
    const ev = deps.downloads.events;
    assert.deepEqual(ev.slice(0, 2), [['heroic', 'begin', 'install', 0], ['dolphin', 'begin', 'install', 0]]);
    assert.deepEqual(ev.filter((e) => e[0] === 'heroic').slice(1), [['heroic', 'progress', 60], ['heroic', 'end', true], ['heroic', 'end', false]],
        'the closing end(false) after the batch is a no-op for an ended job (the activity ignores a second end)');
    assert.deepEqual(ev.filter((e) => e[0] === 'dolphin' && e[1] === 'end')[0], ['dolphin', 'end', false]);
});

test('installFlatpak — the single install\'s job follows the app; without `downloads` nothing breaks', async () => {
    const deps = fakeDeps();
    deps.downloads = fakeDownloads();
    deps.flatpak.runFlatpak = async (args, onLine) => {
        if (args[0] === 'install' && onLine) onLine('something 40% something');
        return { code: 0, out: '' };
    };
    await installHandlers(deps).installFlatpak({ id: 'heroic' });
    assert.deepEqual(deps.downloads.events.slice(0, 3), [['heroic', 'begin', 'install', 0], ['heroic', 'progress', 40], ['heroic', 'end', true]]);
    const plain = fakeDeps();
    await installHandlers(plain).installFlatpak({ id: 'heroic' });
    assert.equal(plain.sent.find((s) => s.channel === 'flatpak-install-done').payload.ok, true);
});
