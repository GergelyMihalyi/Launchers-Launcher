// @ts-check
'use strict';

// Related IPC domains in ONE call (because of the `main.js` line cap): `registerLauncherListIpc` = launcher-manage +
// the in-app flatpak install (gets manage's `addLauncher`, and the variant repair + the `launcherInstall` recheck after re-installing an
// added launcher's flatpak) + launcher-variant (gets manage's `saveLauncherEntry`) + launcher-sections (category + user-made menu sections);
// `registerGamesDomainIpc` = the Games panel's source table + warmup (`gameLoaders`, lib/games/game-loaders.js — returned for the
// startup / return warmup) + games + recent + the game details (`loadGames`) + the RetroArch bulk cover download (`loadGames`,
// `invalidateGameSource`) +
// the game collections + game-sources (`invalidateGameSource`) + the emulator setup (`emuSetup`: game folder, BIOS, the starting config
// before an emulator's launch — `prepareEmulator`) + frame-gen (`getCustomGameSources`) + its setup wizard (`frameGen`) + MangoHud
// (`getCustomGameSources`) + Proton switches + the Steam env wrapper (the three features' env → the Steam games' env files: every saved
// change resyncs them, `onEnvChanged`); `launchEnvs` = the per-game launch env providers (lib/launch/game-launch-env.js), `fpsCapEnv` =
// the async base-FPS cap of a PC game with frame generation (lib/ipc/frame-gen-ipc.js), `steamEnv` = the Steam env handlers (startup
// resync, the launch's `prepareGame`); `registerDevicesIpc` = the machine's devices: output (display + audio, returns its handlers —
// `abandonPendingMonitor`) + TV mode / CEC + Bluetooth + Wi-Fi + power / sleep timer / quit + clipboard — every user quit through ONE
// `createUserQuit` (the controller disconnect, lib/bluetooth/quit-disconnect.js); `registerAppUpkeepIpc` = the
// launcher's own settings and upkeep: preferences + the boot state, the setup wizard, the save backups (returns `saves`), diagnostics +
// the log, the self-update (returns `appUpdates`); `registerLaunchDomainIpc` = the launch state machine (lib/launch/launch-services.js —
// returned: main needs `spawnGame`, the force close, do-not-disturb) + its channels (launch-ipc: gets the machine's spawn / switch /
// cancel / session calls). The channels stay in the member modules, the member constructors check the deps.

const { requireDeps } = require('./require-deps.js');
const { registerLauncherManageIpc } = require('./launcher-manage-ipc.js');
const { registerFlatpakInstallIpc } = require('./flatpak-install-ipc.js');
const { registerLauncherVariantIpc } = require('./launcher-variant-ipc.js');
const { registerLauncherSectionsIpc } = require('./launcher-sections-ipc.js');
const { createGameLoaders } = require('../games/game-loaders.js');
const { registerGamesIpc } = require('./games-ipc.js');
const { registerRecentIpc } = require('./recent-ipc.js');
const { registerGameDetailsIpc } = require('./game-details-ipc.js');
const { registerRetroarchCoversIpc } = require('./retroarch-covers-ipc.js');
const { registerGameCollectionsIpc } = require('./game-collections-ipc.js');
const { registerGameSourcesIpc } = require('./game-sources-ipc.js');
const { registerEmuSetupIpc } = require('./emu-setup-ipc.js');
const { registerFrameGenIpc } = require('./frame-gen-ipc.js');
const { registerFrameGenSetupIpc } = require('./frame-gen-setup-ipc.js');
const { registerMangohudIpc } = require('./mangohud-ipc.js');
const { registerProtonIpc } = require('./proton-ipc.js');
const { registerSteamEnvIpc } = require('./steam-env-ipc.js');
const { registerOutputIpc } = require('./output-ipc.js');
const { registerTvModeIpc } = require('./tv-mode-ipc.js');
const { registerBluetoothIpc } = require('./bluetooth-ipc.js');
const { registerWifiIpc } = require('./wifi-ipc.js');
const { registerSystemPowerIpc } = require('./system-power-ipc.js');
const { registerClipboardIpc } = require('./clipboard-ipc.js');
const { registerPrefsIpc } = require('./prefs-ipc.js');
const { registerSetupIpc } = require('./finish-setup.js');
const { registerSavesIpc } = require('./saves-ipc.js');
const { registerDiagnosticsIpc } = require('./diagnostics-ipc.js');
const { registerUpdateIpc } = require('./update-ipc.js');
const { registerLaunchIpc } = require('./launch-ipc.js');
const { createLaunchServices } = require('../launch/launch-services.js');
const { createClipboardWriter } = require('../clipboard-text.js');
const defaultBluetooth = require('../bluetooth/bluetooth.js');
const { createUserQuit } = require('../bluetooth/quit-disconnect.js');

/**
 * @param {Parameters<typeof registerLauncherManageIpc>[0]
 *   & Omit<Parameters<typeof registerFlatpakInstallIpc>[0], 'addLauncher' | 'afterFlatpakInstall'>
 *   & Omit<Parameters<typeof registerLauncherVariantIpc>[0], 'saveLauncherEntry'>
 *   & Parameters<typeof registerLauncherSectionsIpc>[0]
 *   & { launcherInstall: Pick<ReturnType<typeof import('../launcher-list/launcher-install-state.js').createLauncherInstallState>, 'refresh'> }} deps
 */
function registerLauncherListIpc(deps) {
    requireDeps(deps, ['ipcMain', 'launcherInstall'], 'registerLauncherListIpc');
    // An added launcher's flatpak installed again (its launcher menu's "Install from Flathub"): a native variant whose program is gone
    // switches to it (the variant self-repair), then every launcher is checked again (the "Not installed" mark goes).
    const afterFlatpakInstall = () => variants.repairLauncherVariants().then(() => deps.launcherInstall.refresh({ force: true }));
    const manage = registerLauncherManageIpc(deps);
    const flatpakInstall = registerFlatpakInstallIpc({ ...deps, addLauncher: manage.addLauncher, afterFlatpakInstall });
    const variants = registerLauncherVariantIpc({ ...deps, saveLauncherEntry: manage.saveLauncherEntry });
    const sections = registerLauncherSectionsIpc(deps);
    return { manage, flatpakInstall, variants, sections };
}

/**
 * @param {Parameters<typeof createGameLoaders>[0]
 *   & Omit<Parameters<typeof registerGamesIpc>[0], 'gameLoaders'>
 *   & Parameters<typeof registerRecentIpc>[0]
 *   & Omit<Parameters<typeof registerGameDetailsIpc>[0], 'loadGames'>
 *   & Omit<Parameters<typeof registerRetroarchCoversIpc>[0], 'loadGames' | 'invalidateGameSource'>
 *   & Parameters<typeof registerGameCollectionsIpc>[0]
 *   & Omit<Parameters<typeof registerGameSourcesIpc>[0], 'invalidateGameSource'>
 *   & Omit<Parameters<typeof registerEmuSetupIpc>[0], 'invalidateGameSource' | 'romAccessCheck' | 'grantDir'>
 *   & Omit<Parameters<typeof registerFrameGenIpc>[0], 'getCustomGameSources'>
 *   & Omit<Parameters<typeof registerFrameGenSetupIpc>[0], 'frameGen'>
 *   & Omit<Parameters<typeof registerMangohudIpc>[0], 'getCustomGameSources'>
 *   & Parameters<typeof registerProtonIpc>[0]
 *   & Omit<Parameters<typeof registerSteamEnvIpc>[0], 'envProviders' | 'fpsCapEnv' | 'writeClipboard'>
 *   & { clipboard: Parameters<typeof createClipboardWriter>[0]['clipboard'] }} deps
 */
function registerGamesDomainIpc(deps) {
    requireDeps(deps, ['ipcMain', 'clipboard'], 'registerGamesDomainIpc');
    const gameLoaders = createGameLoaders(deps);
    const { loadGames, invalidateGameSource } = gameLoaders;
    registerGamesIpc({ ...deps, gameLoaders });
    const recent = registerRecentIpc(deps);
    const gameDetails = registerGameDetailsIpc({ ...deps, loadGames });
    registerRetroarchCoversIpc({ ...deps, loadGames, invalidateGameSource });
    registerGameCollectionsIpc(deps);
    const gameSources = registerGameSourcesIpc({ ...deps, invalidateGameSource });
    const emuSetup = registerEmuSetupIpc({
        ...deps, invalidateGameSource, romAccessCheck: gameSources.romAccessCheck, grantDir: gameSources.grantDir,
    });
    let steamEnv = null; // built last: it reads the three features' env
    const onEnvChanged = () => { if (steamEnv) steamEnv.resync().catch(() => {}); };
    const frameGen = registerFrameGenIpc({ ...deps, onEnvChanged, getCustomGameSources: () => gameSources.getCustomGameSources().sources });
    registerFrameGenSetupIpc({ ...deps, frameGen });
    const mangohud = registerMangohudIpc({ ...deps, onEnvChanged, getCustomGameSources: () => gameSources.getCustomGameSources().sources });
    const proton = registerProtonIpc({ ...deps, onEnvChanged });
    const launchEnvs = [frameGen.launchEnv, mangohud.launchEnv, proton.launchEnv];
    const clipboardWriter = createClipboardWriter({ clipboard: deps.clipboard });
    steamEnv = registerSteamEnvIpc({
        ...deps, writeClipboard: clipboardWriter.writeText, envProviders: () => launchEnvs, fpsCapEnv: frameGen.fpsCapEnv,
    });
    return { gameLoaders, recent, gameDetails, gameSources, emuSetup, frameGen, launchEnvs, fpsCapEnv: frameGen.fpsCapEnv, steamEnv };
}

/**
 * @param {Parameters<typeof registerOutputIpc>[0]
 *   & Parameters<typeof registerTvModeIpc>[0]
 *   & Parameters<typeof registerBluetoothIpc>[0]
 *   & Parameters<typeof registerWifiIpc>[0]
 *   & Parameters<typeof registerSystemPowerIpc>[0]
 *   & Parameters<typeof registerClipboardIpc>[0]} deps
 */
function registerDevicesIpc(deps) {
    requireDeps(deps, ['ipcMain', 'quit', 'prefs', 'log'], 'registerDevicesIpc');
    const bluetooth = deps.bluetooth || defaultBluetooth;
    const quit = createUserQuit({
        quit: deps.quit, disconnectGamepads: () => bluetooth.disconnectGamepads(), isEnabled: () => deps.prefs.getDisconnectOnExit(), log: deps.log,
    });
    const d = { ...deps, quit };
    const output = registerOutputIpc(d);
    registerTvModeIpc(d);
    registerBluetoothIpc(d);
    registerWifiIpc(d);
    registerSystemPowerIpc(d);
    registerClipboardIpc(d);
    return { output };
}

/**
 * @param {Parameters<typeof registerPrefsIpc>[0]
 *   & Parameters<typeof registerSetupIpc>[0]
 *   & Parameters<typeof registerSavesIpc>[0]
 *   & Parameters<typeof registerDiagnosticsIpc>[0]
 *   & Parameters<typeof registerUpdateIpc>[0]} deps
 */
function registerAppUpkeepIpc(deps) {
    requireDeps(deps, ['ipcMain'], 'registerAppUpkeepIpc');
    registerPrefsIpc(deps);
    registerSetupIpc(deps);
    const saves = registerSavesIpc(deps);
    registerDiagnosticsIpc(deps);
    const { appUpdates } = registerUpdateIpc(deps);
    return { saves, appUpdates };
}

/**
 * @param {Parameters<typeof createLaunchServices>[0]
 *   & Omit<Parameters<typeof registerLaunchIpc>[0],
 *     'spawnGame' | 'switchToRunning' | 'cancelLaunch' | 'getActiveSession' | 'resumeActiveSession'>} deps
 */
function registerLaunchDomainIpc(deps) {
    requireDeps(deps, ['ipcMain'], 'registerLaunchDomainIpc');
    const launch = createLaunchServices(deps);
    registerLaunchIpc({ ...deps, ...launch });
    return launch;
}

module.exports = { registerLauncherListIpc, registerGamesDomainIpc, registerDevicesIpc, registerAppUpkeepIpc, registerLaunchDomainIpc };
