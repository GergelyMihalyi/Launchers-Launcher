// @ts-check
'use strict';

// Related IPC domains in ONE call (because of the `main.js` line cap): `registerLauncherListIpc` = launcher-manage +
// launcher-variant (variant gets manage's `saveLauncherEntry`) + launcher-sections (category + user-made menu sections);
// `registerGamesDomainIpc` = games + recent + the game details (`loadGames`) + the RetroArch
// bulk cover download (`loadGames`, `invalidateGameSource`) +
// the game collections + game-sources (`invalidateGameSource`) + the emulator setup (`emuSetup`: game folder, BIOS, the starting config
// before an emulator's launch — `prepareEmulator`) + frame-gen (`getCustomGameSources`) + its setup wizard (`frameGen`) + MangoHud
// (`getCustomGameSources`) + Proton switches + the Steam env wrapper (the three features' env → the Steam games' env files: every saved
// change resyncs them, `onEnvChanged`); `launchEnvs` = the per-game launch env providers (lib/launch/game-launch-env.js), `fpsCapEnv` =
// the async base-FPS cap of a PC game with frame generation (lib/ipc/frame-gen-ipc.js), `steamEnv` = the Steam env handlers (startup
// resync, the launch's `prepareGame`). The channels stay in the member modules, the member constructors check the deps.

const { requireDeps } = require('./require-deps.js');
const { registerLauncherManageIpc } = require('./launcher-manage-ipc.js');
const { registerLauncherVariantIpc } = require('./launcher-variant-ipc.js');
const { registerLauncherSectionsIpc } = require('./launcher-sections-ipc.js');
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
const { createClipboardWriter } = require('../clipboard-text.js');

/**
 * @param {Omit<Parameters<typeof registerLauncherManageIpc>[0], never>
 *   & Omit<Parameters<typeof registerLauncherVariantIpc>[0], 'saveLauncherEntry'>
 *   & Parameters<typeof registerLauncherSectionsIpc>[0]} deps
 */
function registerLauncherListIpc(deps) {
    requireDeps(deps, ['ipcMain'], 'registerLauncherListIpc');
    const manage = registerLauncherManageIpc(deps);
    const variants = registerLauncherVariantIpc({ ...deps, saveLauncherEntry: manage.saveLauncherEntry });
    const sections = registerLauncherSectionsIpc(deps);
    return { manage, variants, sections };
}

/**
 * @param {Parameters<typeof registerGamesIpc>[0]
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
    const games = registerGamesIpc(deps);
    const recent = registerRecentIpc(deps);
    const gameDetails = registerGameDetailsIpc({ ...deps, loadGames: games.loadGames });
    registerRetroarchCoversIpc({ ...deps, loadGames: games.loadGames, invalidateGameSource: games.invalidateGameSource });
    registerGameCollectionsIpc(deps);
    const gameSources = registerGameSourcesIpc({ ...deps, invalidateGameSource: games.invalidateGameSource });
    const emuSetup = registerEmuSetupIpc({
        ...deps, invalidateGameSource: games.invalidateGameSource, romAccessCheck: gameSources.romAccessCheck, grantDir: gameSources.grantDir,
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
    return { games, recent, gameDetails, gameSources, emuSetup, frameGen, launchEnvs, fpsCapEnv: frameGen.fpsCapEnv, steamEnv };
}

module.exports = { registerLauncherListIpc, registerGamesDomainIpc };
