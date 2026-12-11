'use strict';

// lib/ipc/ipc-groups.js — related IPC domains in one call (launcher list, devices, app upkeep, launch; the games domain: games-ipc.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeIpcMain, fakeLog } = require('../helpers/ipc.js');
const { tmpDir } = require('../helpers/fs.js');
const { fakeDeps } = require('../helpers/launcher-list-deps.js');
const {
    registerLauncherListIpc, registerDevicesIpc, registerAppUpkeepIpc, registerLaunchDomainIpc,
} = require('../../lib/ipc/ipc-groups.js');

test('registerLauncherListIpc — the channels of manage, the flatpak install, variant AND sections, variant gets the adder of manage', () => {
    const ipcMain = fakeIpcMain();
    const deps = fakeDeps();
    const { manage, variants } = registerLauncherListIpc({ ...deps, ipcMain, launcherInstall: { refresh: async () => {} } });
    for (const ch of ['get-launchers', 'add-launcher', 'remove-launcher', 'install-flatpak', 'install-flatpaks', 'set-launcher-variant',
        'set-launcher-path', 'find-launcher-executables', 'set-launcher-category', 'save-custom-section']) {
        assert.ok(ipcMain.channels().includes(ch), ch);
    }
    assert.equal(typeof manage.saveLauncherEntry, 'function');
    assert.equal(typeof variants.repairLauncherVariants, 'function');
    assert.throws(() => registerLauncherListIpc({ ...deps, ipcMain: undefined }), /missing deps: ipcMain/);
    assert.throws(() => registerLauncherListIpc({ ...deps, ipcMain: fakeIpcMain() }), /missing deps: launcherInstall/);
});

test('registerLauncherListIpc — an added launcher\'s flatpak installed again: the variant repair, THEN a forced install recheck', async () => {
    const ipcMain = fakeIpcMain();
    const deps = fakeDeps();
    const order = [];
    const heroic = { id: 'heroic', name: 'Heroic', cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl'], custom: true };
    deps.customLaunchers.push(heroic);
    deps.seedRaw([heroic]);
    const realRead = deps.launchersLib.readCustomLaunchers;
    deps.launchersLib.readCustomLaunchers = () => { order.push('repair'); return realRead(); };
    const { flatpakInstall } = registerLauncherListIpc({
        ...deps, ipcMain, launcherInstall: { refresh: async (opts) => { order.push(`refresh:${JSON.stringify(opts)}`); } },
    });
    await flatpakInstall.installFlatpak({ id: 'heroic' });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(order.filter((x, i) => order.indexOf(x) === i), ['repair', 'refresh:{"force":true}']);
});

// Any-method stub: every property is a no-op function (the member constructors only store their deps).
const stub = () => new Proxy({}, { get: (_t, key) => (key === 'then' ? undefined : () => {}) });
const safeList = async (label, fn) => ({ ok: true, items: await fn() });

test('registerDevicesIpc — the channels of output, TV mode, Bluetooth, Wi-Fi, power and clipboard; returns the output handlers', () => {
    const ipcMain = fakeIpcMain();
    const { output } = registerDevicesIpc({
        ipcMain, log: fakeLog(), sendToRenderer: () => {}, safeList, audio: stub(), displays: stub(), startupOutputs: stub(),
        tvMode: stub(), cec: stub(), flatpak: stub(), prefs: stub(), tvModeEnter: stub(), runningProcessNames: async () => [],
        quit: () => {}, evdevPads: stub(), config: stub(), bluetooth: stub(), wifi: stub(), systemPower: stub(),
        clipboard: { readText: () => '' },
    });
    for (const ch of ['list-audio-sinks', 'exit-tv-mode', 'list-bt-devices', 'list-wifi', 'system-action', 'read-clipboard-text']) {
        assert.ok(ipcMain.channels().includes(ch), ch);
    }
    assert.equal(typeof output.abandonPendingMonitor, 'function');
    assert.throws(() => registerDevicesIpc({ ipcMain: undefined }), /missing deps: ipcMain/);
});

test('registerDevicesIpc — quit-launcher AND the TV-mode exit go through one user quit: the controllers first, while disconnectOnExit is on', async () => {
    const run = async (enabled, channel) => {
        const order = [];
        let quitDone;
        const quitted = new Promise((r) => { quitDone = r; });
        const ipcMain = fakeIpcMain();
        registerDevicesIpc({
            ipcMain, log: fakeLog(), sendToRenderer: () => {}, safeList, audio: stub(), displays: stub(), startupOutputs: stub(),
            tvMode: { exitTvModeCleanup: async () => { order.push('cleanup'); } }, cec: stub(), flatpak: stub(), tvModeEnter: stub(),
            prefs: { getDisconnectOnExit: () => enabled }, runningProcessNames: async () => [], evdevPads: stub(), config: stub(),
            bluetooth: { disconnectGamepads: async () => { order.push('disconnect'); return []; } }, wifi: stub(), systemPower: stub(),
            quit: () => { order.push('quit'); quitDone(); }, clipboard: { readText: () => '' },
        });
        ipcMain.send(channel);
        await quitted;
        return order;
    };
    assert.deepEqual(await run(true, 'quit-launcher'), ['disconnect', 'quit']);
    assert.deepEqual(await run(false, 'quit-launcher'), ['quit']);
    assert.deepEqual(await run(true, 'exit-tv-mode'), ['cleanup', 'disconnect', 'quit']);
    assert.deepEqual(await run(false, 'exit-tv-mode'), ['cleanup', 'quit']);
});

test('registerAppUpkeepIpc — the channels of prefs, setup, saves, diagnostics and update; returns `saves` + `appUpdates`', () => {
    const ipcMain = fakeIpcMain();
    const { saves, appUpdates } = registerAppUpkeepIpc({
        ipcMain, log: fakeLog(), sendToRenderer: () => {}, safeList, config: stub(), prefs: stub(), repoRoot: tmpDir('gl-upkeep-'),
        version: '0.0.0', relaunch: () => {}, mainController: stub(), autostart: stub(), xdgAutostart: stub(),
        stopDoNotDisturb: () => {}, safeModeReason: null, configRecovery: null, launchersLib: stub(), launcherCatalog: [],
        displays: stub(), audio: stub(), loadLaunchers: () => {}, launchersWithUsage: () => [], isGameActive: () => false,
        logFile: '/nonexistent.log', startupTimeline: stub(), rendererWatchdog: stub(), appInfo: () => ({}), onHostInstall: () => {},
        extraLogs: [], getLaunchers: () => [], isBusy: () => true, isLauncherRunning: async () => false,
    });
    for (const ch of ['get-pref', 'finish-setup', 'get-save-backup-state', 'read-log', 'check-update']) {
        assert.ok(ipcMain.channels().includes(ch), ch);
    }
    for (const fn of [saves.scheduleStartupBackup, saves.autoBackupAfterGame, appUpdates.start, appUpdates.cancel]) {
        assert.equal(typeof fn, 'function');
    }
    assert.throws(() => registerAppUpkeepIpc({ ipcMain: undefined }), /missing deps: ipcMain/);
});

test('registerLaunchDomainIpc — the launch channels get the state machine\'s calls; the machine is returned', async () => {
    const deps = {
        getWindow: () => null, log: fakeLog(), sendToRenderer: () => {}, prefs: { getDoNotDisturb: () => false },
        usage: {}, recentCovers: {}, emulatorSources: {}, recentGamesMerge: {}, launcherInstall: { recheckTarget: () => {} },
        launchersPayload: () => [], getLaunchers: () => [], foregroundGuard: { schedule: () => {}, raise: () => {} },
        scheduleReturnWarmup: () => {}, windowReveal: { revealAfterOutputs: async () => {} },
        hooks: { onLauncherShown: () => {}, onLauncherHidden: () => {}, onLaunchSequenceStart: () => {}, onLaunchSequenceEnd: () => {} },
        isLauncherRunning: async () => ({ running: false }), corePathForSystem: () => null, isSteamRunning: () => false,
    };
    const ipcMain = fakeIpcMain();
    const launch = registerLaunchDomainIpc(/** @type {any} */ ({ ...deps, ipcMain }));
    for (const ch of ['launch-app', 'launch-game', 'cancel-launch', 'get-active-session', 'resume-active-session']) {
        assert.ok(ipcMain.channels().includes(ch), ch);
    }
    assert.equal(typeof launch.spawnGame, 'function');
    assert.equal(await ipcMain.invoke('get-active-session'), null);
    assert.throws(() => registerLaunchDomainIpc(/** @type {any} */ (deps)), /missing deps: ipcMain/);
});
