// @ts-check
// The Electron main process "composition root": constructs the `lib/` services, wires the
// `registerXIpc({ ipcMain, … })` functions of the `lib/ipc/` modules (the channel name lives next to
// its handler body), and drives the lifecycle. No business logic belongs here.
//
// Sections — each relies only on the ones above it; callbacks passed at construction time
// (e.g. `launchersPayload`) only run AFTER `app.whenReady()`, by when everything is constructed:
//   1. Early steps (BEFORE ready)   2. Launcher-list state   3. Services
//   4. Window                       5. IPC per domain (+ the launch state machine)   6. Lifecycle
// Cohesive groups are built by one factory call each (lib/games/game-data-services.js, lib/window/window-services.js,
// lib/ipc/ipc-groups.js — the launch state machine among them) — main.js keeps the shared state and the order.
const { app, BrowserWindow, clipboard, ipcMain: rawIpcMain, screen } = require('electron');
const os = require('os');

const config = require('./lib/config/config.js');
const { bootConfig } = require('./lib/config/config-boot.js');
const { appLog, appLogFile } = require('./lib/log/app-log.js');
const { GAMES_WARMUP_START_DELAY_MS, GAMES_WARMUP_RETURN_DELAY_MS } = require('./lib/timings.js');
const { setAppVariants } = require('./lib/xdg.js');
const { desktopEnv } = require('./lib/desktop-env.js');
const { markHealthy } = require('./lib/startup/safe-mode.js');
const { applyEarlySwitches } = require('./lib/startup/early-switches.js');
const { createStartupTimeline, formatTimeline } = require('./lib/startup/startup-timeline.js');
const { createAppExit } = require('./lib/startup/app-exit.js');
const { setFormatDriftLogger } = require('./lib/host-deps/format-drift.js');
const selftest = require('./lib/host-deps/selftest.js');
const prefs = require('./lib/prefs.js');
const launchersLib = require('./lib/launcher-list/launcher-list.js');
const { createLauncherState } = require('./lib/launcher-list/launcher-state.js');
const { createLauncherLiveState } = require('./lib/launcher-list/launcher-live-state.js');
const flatpak = require('./lib/flatpak/flatpak-cli.js');
const { setDownloadObserver } = require('./lib/net.js');
// Launcher discovery (the registry emulators' modules lazily, in the descriptor — lib/launchers/emulator-sources/)
const { findInstalledGamesCached: findInstalledSteamGames, defaultSteamRoot, isSteamRunning } = require('./lib/launchers/steam-library.js');
const { findInstalledGamesCached: findInstalledHeroicGames, heroicConfigRoot } = require('./lib/launchers/heroic-library.js');
const lutrisLibrary = require('./lib/launchers/lutris-library.js');
const {
    findSystemCountsCached: findRetroarchSystemCounts, findGamesForSystemCached: findRetroarchGamesForSystem, retroarchConfigRoot,
} = require('./lib/launchers/retroarch-library.js');
const { corePathForSystem } = require('./lib/launchers/retroarch-cores.js');
const { runStartupSteps: runEmulatorStartupSteps } = require('./lib/launchers/emulator-sources/emulator-sources.js');
const { createGameDataServices } = require('./lib/games/game-data-services.js');
// Outputs / TV / devices
const displays = require('./lib/output/displays.js');
const audio = require('./lib/output/audio.js');
const cec = require('./lib/output/cec.js');
const tvMode = require('./lib/output/tv-mode.js');
const startupOutputs = require('./lib/output/startup-outputs.js');
const { createEvdevPads } = require('./lib/evdev/evdev-pads.js');
const { createSystemPower } = require('./lib/system-power.js');
// Sidecars
const mainController = require('./lib/sidecars/main-controller.js');
const tvModeEnter = require('./lib/sidecars/tv-mode-enter.js');
const autostart = require('./lib/sidecars/autostart.js');
const xdgAutostart = require('./lib/sidecars/xdg-autostart.js');
const { resyncSidecars } = require('./lib/sidecars/sidecar-sync.js');
// Launch / window
const running = require('./lib/launch/running.js');
const { createWindowServices } = require('./lib/window/window-services.js');
const { createLauncherWatchers } = require('./lib/launch/launcher-watchers.js');
// IPC — one `register*Ipc` per domain
const { createSafeList } = require('./lib/ipc/safe-list.js');
const {
    registerLauncherListIpc, registerGamesDomainIpc, registerDevicesIpc, registerAppUpkeepIpc, registerLaunchDomainIpc,
} = require('./lib/ipc/ipc-groups.js');
const { electronAppInfo } = require('./lib/ipc/diagnostics-ipc.js');
const { registerDownloadsIpc } = require('./lib/ipc/downloads-ipc.js');

// ═══ 1. Early steps (BEFORE ready) ═══════════════════════════════════════════════════════════

// The single-instance lock lives in `bootstrap.js` (BEFORE `require('./main.js')`) — a second
// instance never loads this file. Only the bring-to-front is here (built in section 4).
let mainWindow;
app.on('second-instance', () => bringToFront());

// The log comes first so every startup step can log in place — the SAME instance as bootstrap.js's (lib/log/app-log.js). It lives
// under `~/.local/share` (not `app.getPath('logs')`) — the host scripts look there too. Launched games' stdout does NOT go here (`LAUNCHER_DEBUG_CHILD`).
const logFile = appLogFile();
const log = appLog();
setFormatDriftLogger((msg) => log.warn(msg));

// The catalog of addable launchers (every active launcher lives in `customLaunchers`).
const launcherCatalog = require('./data/launcher-catalog.json');

// Config: corrupt-file rescue (from the newest intact daily backup) → normalization → daily backup → schema migrations.
const { configRecovery } = bootConfig({ catalog: launcherCatalog, log });

// Safe mode, GPU, screen-reader switch, the graphics platform (Wayland / X11 — decided from the socket, never from env variables),
// autoplay: the decisions Chromium needs before `whenReady`, each logged in place.
const { safeMode, gpu, ozone } = applyEarlySwitches({ app, log, feedback: prefs.getFeedback() });
const startupTimeline = createStartupTimeline();

// ═══ 2. Launcher-list state ══════════════════════════════════════════════════════════════════

// The active launchers (`raw()` = `customLaunchers`, `list()` = ordered + accents + categories) + the variant map handed to lib/xdg.js.
const launcherState = createLauncherState({ launchersLib, catalog: launcherCatalog, config, setAppVariants });
launcherState.load();

// ═══ 3. Services (Electron-free factories) ═══════════════════════════════════════════════════

// Guarded renderer send: during close/reload the window may already be null when an async command ends.
function sendToRenderer(channel, payload) {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

const safeList = createSafeList(log); // the `{ ok, items }` answer of the query handlers

// The game-data layer: worker scans, emulator descriptors, usage / recently played, cover downloads (lib/games/game-data-services.js).
const {
    scanPool, workerScans, emulatorSources, usage, coverMisses, coverDownload, thumbIndex, ensureRetroarchThumbnails, recentCovers,
    recentGamesMerge,
} = createGameDataServices({
    config, log, prefs, sendToRenderer, getLaunchers: launcherState.list,
    launchersPayload: () => launchersWithUsage(), onDerivedChanged: () => pushLauncherState(),
});

// The launcher tiles' live state: "● RUNNING" (polled only while the window is visible) + "Not installed" (rechecked when it shows
// again) + usage, as the `get-launchers` / `launchers-changed` / `running-changed` payload (`launchersWithUsage`; `pushLauncherState` sends it).
const { runningPoll, launcherInstall, launchersWithUsage, pushLauncherState } = createLauncherLiveState({ launcherState, usage, log, sendToRenderer });

// PS combo → which controller (MAC), from kernel evdev events (the Gamepad API gives no MAC) + the PS + Select hold
// (force close the launched app, works with the launcher hidden too — `forceCloseSession` is only called after whenReady).
const evdevPads = createEvdevPads({ log, onHoldCombo: () => { if (prefs.getForceCloseCombo()) forceCloseSession().catch(() => {}); } });
// While the window is in front: the "● RUNNING" poller, the install recheck, the evdev watcher (lib/launch/launcher-watchers.js).
const launcherWatchers = createLauncherWatchers({ runningPoll, launcherInstall, evdevPads, prefs, safe: safeMode.safe });

// System-action whitelist + sleep timer.
const systemPower = createSystemPower({ log, sendToRenderer });

// Every exit's stop steps (`app.exit()` skips `will-quit`: the relaunch paths and bootstrap.js's error handler run them explicitly, or e.g.
// the do-not-disturb `kde-inhibit` would stay up) + the relaunch by the watcher's exit-code convention (lib/startup/app-exit.js).
const { forceQuitCleanup, relaunch } = createAppExit({ app, log, stopSteps: [
    () => coverMisses.flush(), () => outputHandlers.abandonPendingMonitor(), () => systemPower.clearSleepTimer(),
    () => doNotDisturb.stop(), () => scanPool.terminate(), () => evdevPads.stop(),
    () => log.flushSync(), // last: the lines above too — `app.exit()` does not wait for a pending append
] });

// ═══ 4. Window ══════════════════════════════════════════════════════════════════════════════

// "A game holds the screen": `launchSequenceActive` = a game is starting / running (set by the launch controller, section 5),
// `hostInstallActive` = the polkit password dialog of a package install — the foreground guard pauses for both.
let launchSequenceActive = false;
let hostInstallActive = false;
// The kiosk window + the services around it: foreground guard, output mover, startup reveal, crash guard / start check / hang watchdog.
const { foregroundGuard, launcherMover, windowReveal, rendererWatchdog, createWindow, bringToFront } = createWindowServices({
    app, BrowserWindow, screen, repoRoot: __dirname, log, config, prefs, displays, ozonePlatform: ozone.platform, safeMode, gpu,
    startupTimeline, getWindow: () => mainWindow, sendToRenderer, forceQuitCleanup, relaunch,
    isScreenBusy: () => launchSequenceActive || hostInstallActive, isGameRunning: () => launchSequenceActive,
    onIdleChange: (idle) => runningPoll.setPaused(idle), // nobody looks at the "● RUNNING" badge under the screensaver
    // The page's first load: the warmup of the Games panel sources (not in safe mode).
    onFirstLoad: () => gameLoaders.scheduleGamesWarmup('startup', {}, GAMES_WARMUP_START_DELAY_MS, () => {
        if (startupTimeline.mark('warmupDone')) log(formatTimeline(startupTimeline.list()));
        gameDetails.refreshGameMetadata(); // GameTDB / nlib / Steam store data (never throws)
        appUpdates.start(); // background update of the added launchers (lib/update/app-updates.js)
    }),
});
// The polkit password dialog is up (a package install / removal): the guard pauses, then brings the launcher back.
const setHostInstallActive = (active) => { hostInstallActive = active; if (!active) foregroundGuard.schedule(); };

// ═══ 5. IPC per domain (+ the launch state machine) ══════════════════════════════════════════
// An exception thrown in a listener must not become a fatal `uncaughtException` (lib/ipc/ipc-guard.js).
const ipcMain = require('./lib/ipc/ipc-guard.js').guardIpcMain(rawIpcMain, (m) => log.error(m), { warn: (m) => log.warn(m) });

// Downloads in progress → the top bar's chips: every lib/net.js download by its target folder + the install / update jobs below.
const downloads = registerDownloadsIpc({ ipcMain, sendToRenderer, log, setDownloadObserver, getLaunchers: launcherState.list, launcherCatalog,
    retroarchConfigRoot, emulatorSources });

// Launcher list: query, order, accent, add/remove, flatpak install, variant.
// After a native ↔ flatpak variant switch the game lists came from the old root → reload.
function reloadLaunchers() {
    if (!launcherState.load()) return;
    log(`[launcher] variant switch → reloading the game lists: ${launcherState.variantsKey()}`);
    usage.invalidateDerivedRecent();
    gameLoaders.refreshGames().catch((err) => log(`[warmup] variant: ${err.message}`));
}
const { variants: launcherVariants } = registerLauncherListIpc({
    ipcMain, launchersLib, launcherCatalog, log, sendToRenderer, safeList, reloadLaunchers, flatpak, config, repoRoot: __dirname, downloads,
    getLaunchersRaw: launcherState.raw, setLaunchers: launcherState.setList, launchersPayload: () => launchersWithUsage(), launcherInstall,
});

// Games panel (lists, covers, warmup) + favorites/Continue/stats + source settings + frame generation.
const { gameLoaders, gameSources, emuSetup, gameDetails, launchEnvs, fpsCapEnv, steamEnv } = registerGamesDomainIpc({
    ipcMain, config, log, clipboard, repoRoot: __dirname, sendToRenderer, safeList, usage, emulatorSources, recentGamesMerge, recentCovers,
    findInstalledSteamGames, defaultSteamRoot, findInstalledHeroicGames, heroicConfigRoot,
    prefs, downloadFile: coverDownload, lutrisLibrary, workerScans, scan: (source, args) => scanPool.scan(source, args), pushLauncherState,
    coverMisses, findRetroarchSystemCounts, findRetroarchGamesForSystem, ensureRetroarchThumbnails, retroarchConfigRoot, thumbIndex,
    invalidateDerivedRecent: () => usage.invalidateDerivedRecent(),
    getActiveLaunchers: launcherState.list, getLaunchers: launcherState.raw, listMonitors: () => displays.listMonitors(),
    onHostInstall: setHostInstallActive, spawnGame: (...a) => spawnGame(...a), // the launch controller is built below (section 5)
    isGameActive: () => launchSequenceActive, // a warmup due meanwhile waits for the game's end
});

// The launch domain (lib/ipc/ipc-groups.js): the launch window state machine (spawn + watchdog, blur-hide, `bringToFront`, external-PID
// watch) + the session's bookkeeping + do-not-disturb while playing (`recover()`s an earlier crashed run's GNOME banners at
// construction) + the `launch-*` channels (payload validation, "running → switch", cmd/args, cancel, the running session).
const { spawnGame, forceCloseSession, doNotDisturb, takeOverRunningSession, forgetSession } = registerLaunchDomainIpc({
    ipcMain, getWindow: () => mainWindow, log, sendToRenderer, prefs, usage, recentCovers, emulatorSources, launcherInstall,
    launchersPayload: () => launchersWithUsage(), getLaunchers: launcherState.list, foregroundGuard, windowReveal,
    scheduleReturnWarmup: (appId) => {
        if (safeMode.safe) return;
        gameLoaders.scheduleGamesWarmup('return', { invalidate: gameLoaders.warmupSourcesForAppId(appId) }, GAMES_WARMUP_RETURN_DELAY_MS);
    },
    hooks: {
        onLauncherShown: launcherWatchers.onShown,
        onLauncherHidden: launcherWatchers.onHidden,
        onLaunchSequenceStart: () => { launchSequenceActive = true; appUpdates.cancel(); }, // + do-not-disturb, by its pref
        onLaunchSequenceEnd: () => { launchSequenceActive = false; savesHandlers.autoBackupAfterGame(); },
    },
    getLaunchOption: (key) => prefs.getGameLaunchOption(key),
    launchEnvs, fpsCapEnv, prepareSteamGame: (appid) => steamEnv.prepareGame(appid), prepareEmulator: emuSetup.prepareEmulator,
    isLauncherRunning: (launcher) => running.isLauncherRunning(launcher, os.homedir()),
    corePathForSystem: (system) => corePathForSystem(retroarchConfigRoot(), system),
    isSteamRunning: () => isSteamRunning(os.homedir()), getCustomGameSources: () => gameSources.getCustomGameSources().sources,
});

// The machine's devices: audio + display, TV mode / CEC (`exit-tv-mode` ends with `app.quit()`), controllers (BT), Wi-Fi,
// power off / reboot / suspend + sleep timer + quit, clipboard.
const { output: outputHandlers } = registerDevicesIpc({
    ipcMain, log, sendToRenderer, safeList, config, prefs, audio, displays, startupOutputs, getVolumeMax: prefs.getVolumeMax,
    moveWindowToOutput: (output) => launcherMover.moveTo(output), tvMode, cec, flatpak, tvModeEnter, evdevPads, systemPower, clipboard,
    runningProcessNames: (names) => running.runningProcessNames(names), quit: () => { forgetSession(); app.quit(); }, // a user quit
});

// The launcher's own upkeep: preferences (feedback, language, the trivial switches) + the synchronous boot state, the setup wizard,
// game save backups, diagnostics + log (+ the hourly `[resources]` log line, lib/log/resource-log.js), the self-update + background
// launcher updates + settings restore + "What's new".
const { saves: savesHandlers, appUpdates } = registerAppUpkeepIpc({
    ipcMain, log, sendToRenderer, safeList, config, prefs, repoRoot: __dirname, version: app.getVersion(), relaunch, downloads,
    mainController, autostart, xdgAutostart, onSteamEnvChanged: () => { steamEnv.resync().catch(() => {}); },
    stopDoNotDisturb: () => doNotDisturb.stop(), safeModeReason: safeMode.safe ? safeMode.reason : null, configRecovery,
    launchersLib, launcherCatalog, displays, audio, loadLaunchers: reloadLaunchers, launchersWithUsage, applyRomRoot: emuSetup.setRomRoot,
    isGameActive: () => launchSequenceActive, logFile, startupTimeline, rendererWatchdog, onHostInstall: setHostInstallActive,
    appInfo: () => electronAppInfo({ app, gpuReason: gpu.reason, ozone: ozone.platform, desktop: desktopEnv() }),
    appMetrics: () => app.getAppMetrics(), ipcBlocks: ipcMain.blockStats, scan: (source, args) => scanPool.scan(source, args),
    getLaunchers: launcherState.list, isBusy: () => launchSequenceActive || hostInstallActive,
    isLauncherRunning: async (l) => (await running.isLauncherRunning(l, os.homedir())).running,
});
savesHandlers.scheduleStartupBackup();

// ═══ 6. Lifecycle ════════════════════════════════════════════════════════════════════════════

app.whenReady().then(async () => {
    startupTimeline.mark('appReady');
    // Align the sidecar files with the stored config (for a hand-edited config / fresh clone).
    resyncSidecars({ prefs, mainController, tvModeEnter, autostart, xdgAutostart, steamEnv, repoRoot: __dirname, log });
    // A game a crashed run left running → its session is taken over, and the window stays hidden until it ends: no TV power-on, no
    // output switch, no reveal on top of the game (lib/launch/session-handoff.js; the reveal comes with the session's end).
    const resumed = takeOverRunningSession();
    if (!safeMode.safe && !resumed) startupOutputs.maybePowerOnTv(log); // as early as possible: the TV may wake up during boot
    // The window is created HIDDEN at once — its page loads during the output switch — and shown only AFTER the outputs: a window
    // that loses its output while being mapped never shows up ("no picture", Electron 44). lib/startup/window-reveal.js
    mainWindow = createWindow();
    startupTimeline.mark('windowCreated');
    if (!resumed) await windowReveal.revealAfterOutputs(safeMode.safe ? null : () => startupOutputs.applyStartupOutputs(log));
    // Native ↔ flatpak self-repair; `launchers-changed` on change.
    launcherVariants.repairLauncherVariants().catch(() => {});
    if (!resumed) launcherWatchers.onShown(); // else at the return from the game
    selftest.logMissingCommands(log); // only the missing commands are logged
    gameSources.syncMelondsGrantsAtStartup(); // the flatpak grants of melonDS's ROM folders outside $HOME (never rejects)
    runEmulatorStartupSteps(emulatorSources, log); // one-time steps of the emulator descriptors (e.g. DuckStation's gamedb check)
});

app.on('will-quit', () => {
    markHealthy(); // normal exit = not a crash
    forceQuitCleanup();
});
app.on('window-all-closed', () => app.quit());

module.exports = { forceQuitCleanup };
