// @ts-check
'use strict';

// Bodies of the launch IPC handlers (`launch-app`; `launch-game` { kind, … } routed by `kind` to one handler per game source);
// `registerLaunchIpc({ ipcMain, … })` registers the channels next to them (the pure cmd/args builders: lib/launch/launch-specs.js; the pre-spawn checks: lib/launch/launch-gates.js; the registry
// emulators' launch: lib/launch/emulator-game-launch.js). The spawn / window-hide state machine stays in lib/launch/launch-controller.js
// — main injects it as `spawnGame` / `switchToRunning`. The module does NOT know Electron / paths / `os`: the caller pre-binds every
// machine-specific thing (launcher list, retroarch core path, steam homedir) in `deps`.

/** @typedef {import('../types.js').Launcher} Launcher */

const { createGameLaunchEnv } = require('../launch/game-launch-env.js');
const { createLaunchGates } = require('../launch/launch-gates.js');
const { createEmulatorGameLaunch } = require('../launch/emulator-game-launch.js');
const { createLaunchRequests } = require('../launch/launch-requests.js');
const {
    steamLaunchSpec, variantExecSpec, findSteamLauncher, steamAppId, heroicGameArgs, heroicMeta, retroarchGameArgs,
    lutrisLaunchSpec, lutrisGameId, withName,
} = require('../launch/launch-specs.js');
const customRoms = require('../launchers/custom-roms-library.js');
const { splitArchivePath } = require('../launchers/shared/libretro-archive-path.js');
const { requireDeps } = require('./require-deps.js');
const { str, plainObject, PATH_MAX } = require('../validate.js');
const { gameKey, retroarchRomKey, RETROARCH_LAUNCH_APP_ID } = require('../../shared/game-key.js');

/**
 * The handler factory's own deps; the pre-spawn checks' deps (`isLauncherRunning`, `log`, `sendToRenderer` + the optional, injectable
 * `fileStatus`, `prepareEmulator`, `closeLauncher`, `processEnvHas`, `processEnvOf`) are lib/launch/launch-gates.js's.
 * @typedef {Object} LaunchHandlerDeps
 * @property {() => Launcher[]} getLaunchers
 * @property {(launch: import('../types.js').GameLaunch) => unknown} spawnGame
 * @property {(launcher: Launcher, pid: number|null) => unknown} switchToRunning
 * @property {(launcher: Launcher) => Promise<{ running: boolean, pid: number|null }>} isLauncherRunning
 * @property {(system: string) => (string|null)} corePathForSystem   (pre-bound to the retroarch config root)
 * @property {() => boolean} isSteamRunning   (logging only)
 * @property {import('../types.js').Logger} log
 * @property {(channel: string, payload?: unknown) => void} sendToRenderer
 * @property {() => any[]} [getCustomGameSources]   the custom ROM-folder sources
 * @property {(key: string) => string} [getLaunchOption]   the game's launch options (`gameLaunchOptions`, lib/launch/launch-options.js)
 * @property {Array<(key: string) => Record<string, string>>} [launchEnvs]   the game's generated env per feature (frame generation,
 *   MangoHud — lib/ipc/ipc-groups.js `launchEnvs`)
 * @property {(key: string) => Promise<Record<string, string>>} [fpsCapEnv]   the base-FPS cap of a PC game with frame generation
 *   (lib/ipc/frame-gen-ipc.js)
 * @property {(appid: string) => Promise<void>} [prepareSteamGame]   writes the Steam game's env file for the launch-option wrapper
 *   (lib/ipc/steam-env-ipc.js `prepareGame`; never throws)
 * @property {Record<string, any>} emulatorSources   descriptor of the registry emulators (lib/launchers/emulator-sources/)
 *   — every registry source launches by its `launch` field (path form, or the id form of the `idLaunch` ones)
 */

/** @param {Parameters<typeof createLaunchGates>[0] & LaunchHandlerDeps} deps */
function createLaunchHandlers(deps) {
    const {
        getLaunchers, spawnGame, switchToRunning, isLauncherRunning,
        corePathForSystem, isSteamRunning, log, sendToRenderer,
        getCustomGameSources = () => [],
        getLaunchOption = () => '',
        launchEnvs = [],
        fpsCapEnv = async () => ({}),
        prepareSteamGame = async () => {},
        emulatorSources,
    } = deps;
    requireDeps(deps, ['getLaunchers', 'spawnGame', 'switchToRunning', 'isLauncherRunning', 'corePathForSystem', 'isSteamRunning', 'log', 'sendToRenderer', 'emulatorSources'], 'createLaunchHandlers');

    const findLauncher = (id) => getLaunchers().find((l) => l.id === id);
    const gates = createLaunchGates(deps);
    const { rejectLaunch, rejectIfMissing, whenEmulatorReady, freshLauncherReady } = gates;
    // The game's saved launch options + frame-generation env built into the spawn command (lib/launch/game-launch-env.js).
    const withLaunchOptions = createGameLaunchEnv({ getLaunchOption, envProviders: launchEnvs, log });
    const { launchEmulatorGame } = createEmulatorGameLaunch({ findLauncher, spawnGame, log, emulatorSources, gates, withLaunchOptions });

    async function launchApp(appId) {
        const launcher = getLaunchers().find((l) => l.id === appId);
        if (!launcher) {
            // the renderer's list may be a step behind (a launcher removed meanwhile): release its loading screen
            rejectLaunch(String(appId), `Unknown launcher id: ${appId}`, 'err.unknownLauncher');
            return;
        }
        let status = /** @type {{ running: boolean, pid: number|null }} */ ({ running: false, pid: null });
        try {
            status = await isLauncherRunning(launcher);
        } catch (err) {
            log(`Running-check error (${appId}): ${err.message}`);
        }
        // Already running -> switch to its window (no new instance)
        if (status.running) {
            switchToRunning(launcher, status.pid);
        } else {
            await whenEmulatorReady(appId, () => spawnGame({ appId, cmd: launcher.cmd, args: launcher.args }));
        }
    }

    // RetroArch: `path` is the ROM path of the chosen .lpl entry, `system` picks the installed core from it
    // (lib/launchers/retroarch-cores.js `SYSTEM_CORES`).
    async function launchRetroarchGame(payload) {
        const req = payload || {};
        const system = str(req.system);
        const romPath = str(req.path, PATH_MAX);
        if (!system || !romPath) {
            rejectLaunch(RETROARCH_LAUNCH_APP_ID, 'Missing system or ROM path', 'err.retroMissingPath');
            return;
        }
        // A zipped ROM is `<archive>.zip#<member>` (not a file on disk) — the archive must exist; RetroArch gets the whole path.
        if (await rejectIfMissing(RETROARCH_LAUNCH_APP_ID, splitArchivePath(romPath).file)) return;
        const core = corePathForSystem(system);
        if (!core) {
            log(`RetroArch launch: no core installed for this system: ${system}`);
            sendToRenderer('app-error', {
                appId: RETROARCH_LAUNCH_APP_ID, error: 'No core installed for this system', errorKey: 'err.retroNoCore',
            });
            return;
        }
        // `usage` is shared (`retroarch-game`); "recently played" is NOT stored from here but derived from
        // RetroArch's `content_history.lpl` at read time — the `romPath` booked with the usage is its entry's floor (lib/recent/usage.js).
        const spec = variantExecSpec(findLauncher('retroarch'), retroarchGameArgs(core, romPath));
        // Options of RetroArch ROMs are keyed by path (the playlist label is not in the payload): `retroarch-rom:<path>`.
        const run = withLaunchOptions(retroarchRomKey(romPath), spec, romPath);
        spawnGame({ appId: RETROARCH_LAUNCH_APP_ID, cmd: run.cmd, args: run.args, extra: { ...run.extra, romPath } });
    }

    // Steam: the URL goes to the (running) client, so no env reaches the game this way — it gets it from the env file its launch-option
    // wrapper reads, written right here (lib/ipc/steam-env-ipc.js).
    async function launchSteamGame(payload) {
        const appid = steamAppId(payload);
        if (!appid) {
            rejectLaunch('steam-game', 'Missing or invalid Steam appid', 'err.steamMissingAppid');
            return;
        }
        await prepareSteamGame(appid);
        const spec = steamLaunchSpec(findSteamLauncher(getLaunchers()), appid);
        log(`Starting Steam game (${spec.cmd}): appid ${appid} (Steam running: ${isSteamRunning()})`);
        spawnGame({ appId: gameKey('steam', appid), cmd: spec.cmd, args: spec.args, extra: withName(undefined, payload) });
    }

    // Heroic: the game's frame generation / MangoHud env goes to the NEW Heroic process (`--env=` for the flatpak), which passes its own
    // env on to the game. A Heroic that is already running would only get the deep link — `freshLauncherReady`.
    async function launchHeroicGame(payload) {
        const req = payload || {};
        const appName = str(req.appName);
        const runner = str(req.runner, 40);
        const { name, cover } = req;
        const key = gameKey('heroic', appName || '?');
        if (!appName || !runner || !/^[a-z0-9_-]+$/i.test(runner)) {
            rejectLaunch(key, 'Missing appName or runner', 'err.heroicMissingArgs');
            return;
        }
        const launcher = findLauncher('heroic');
        const spec = variantExecSpec(launcher, heroicGameArgs(appName, runner));
        /** @type {Record<string, string>} */
        let capEnv = {};
        try { capEnv = await fpsCapEnv(key); } catch (err) { log(`FPS cap error (${key}): ${err.message}`); }
        const run = withLaunchOptions(key, spec, null, { userOptions: false, extraEnv: capEnv });
        if (run.generated && launcher && !(await freshLauncherReady(launcher, key, appName, req, run))) return;
        spawnGame({
            appId: key, cmd: run.cmd, args: run.args, meta: heroicMeta(appName, runner, name, cover), extra: withName(run.extra, req),
        });
    }

    function launchLutrisGame(payload) {
        const id = lutrisGameId(payload);
        if (!id) {
            rejectLaunch('lutris-game', 'Missing or invalid Lutris game id', 'err.lutrisMissingId');
            return;
        }
        const lutrisLauncher = getLaunchers().find((l) => l.id === 'lutris');
        const spec = lutrisLaunchSpec(lutrisLauncher, id);
        spawnGame({ appId: gameKey('lutris', id), cmd: spec.cmd, args: spec.args, extra: withName(undefined, payload) });
    }

    // Game of a custom ROM-folder source: `{ launcherId, path, name? }`. The file must be UNDER one of the folders of the
    // source set for the launcher, with a matching extension (the renderer must not launch an arbitrary file); the command
    // is the added launcher's `cmd`/`args` + the arguments built from the template. "Recently played" is booked at launch
    // time (under the launcher's card).
    async function launchCustomGame(payload) {
        const { launcherId, path: romPath, name } = payload || {};
        const source = getCustomGameSources().find((s) => s.launcherId === launcherId);
        if (!source) {
            rejectLaunch('custom-game', `No ROM source for this launcher: ${launcherId}`, 'err.customNoSource');
            return;
        }
        if (typeof romPath !== 'string' || !romPath) {
            rejectLaunch('custom-game', 'Missing ROM path', 'err.customMissingPath');
            return;
        }
        // The cheap, pure gate first (folder + extension), then the existence out of process (a sleeping NAS must not freeze main).
        if (!customRoms.isRomInSource(source, romPath)) {
            rejectLaunch('custom-game', `The file is not in the configured ROM folder: ${romPath}`, 'err.customOutsideSource');
            return;
        }
        if (await rejectIfMissing('custom-game', romPath, { regularFile: true })) return;
        const launcher = findLauncher(launcherId);
        if (!launcher) {
            rejectLaunch('custom-game', `The launcher is no longer added: ${launcherId}`, 'err.customNoSource');
            return;
        }
        const id = customRoms.customGameId(launcherId, romPath);
        const args = [...(launcher.args || []), ...customRoms.buildCustomGameArgs(source.argsTemplate, romPath)];
        const key = gameKey('custom', id);
        const run = withLaunchOptions(key, { cmd: launcher.cmd, args }, romPath);
        spawnGame({
            appId: key, cmd: run.cmd, args: run.args, meta: customRoms.customGameMeta(launcherId, id, name, romPath),
            extra: withName(run.extra, payload),
        });
    }

    // `launch-game` { kind, … }: the kind's handler; any other kind is a registry emulator's source (an unknown one → the emulator
    // launch's `err.unknownGameSource` app-error, no spawn).
    const GAME_LAUNCHES = {
        steam: launchSteamGame, heroic: launchHeroicGame, retroarch: launchRetroarchGame, lutris: launchLutrisGame, custom: launchCustomGame,
    };
    /** @param {unknown} payload */
    function launchGame(payload) {
        const { kind, ...req } = plainObject(payload) ? /** @type {Record<string, any>} */ (payload) : {};
        if (typeof kind === 'string' && Object.hasOwn(GAME_LAUNCHES, kind)) return GAME_LAUNCHES[kind](req);
        return launchEmulatorGame({ ...req, source: kind });
    }

    return {
        launchApp, launchGame, launchRetroarchGame, launchSteamGame, launchHeroicGame, launchLutrisGame,
        launchEmulatorGame, launchCustomGame,
    };
}

/**
 * The `launch-*` channels + cancelling a launch + the running session.
 * @param {Parameters<typeof createLaunchHandlers>[0] & {
 *   ipcMain: import('../types.js').IpcMainLike,
 *   cancelLaunch: (opts?: { beforeSpawn?: boolean }) => Promise<{ killed: boolean, spawned?: boolean }>,
 *   getActiveSession: () => ({ appId: string, name: string, cover: string|null } | null),
 *   resumeActiveSession: (opts?: { strict?: boolean }) => Promise<{ ok: boolean, activated: boolean, hidden: boolean }> }} deps
 */
function registerLaunchIpc(deps) {
    const { ipcMain, cancelLaunch, getActiveSession, resumeActiveSession } = deps;
    requireDeps(deps, ['ipcMain', 'cancelLaunch', 'getActiveSession', 'resumeActiveSession'], 'registerLaunchIpc');
    // Each launch call is a request; a stale one (cancelled / replaced while it waited) spawns nothing (lib/launch/launch-requests.js).
    const requests = createLaunchRequests(deps);
    // Its replies too: a stale request's late `app-error` / `launcher-restart-needed` would tear down the NEWER launch's loading screen.
    const h = createLaunchHandlers({
        ...deps,
        spawnGame: requests.guard('spawn', deps.spawnGame, { reaches: true }),
        switchToRunning: requests.guard('switch', deps.switchToRunning, { reaches: true }),
        sendToRenderer: requests.guard('reply', deps.sendToRenderer),
    });
    ipcMain.on('launch-app', (event, appId) => requests.run(() => h.launchApp(appId)));
    // A game of any source: { kind: 'steam' | 'heroic' | 'retroarch' | 'lutris' | 'custom' | <registry emulator id>, …params }.
    ipcMain.on('launch-game', (event, payload) => requests.run(() => h.launchGame(payload)));
    // Cancel a launch on the loading screen (hold ○): `{ killed }` — the launcher comes back. A request still before its spawn stops
    // nothing: the child still tracked is the previous game's (a launch picked over a running game), which keeps running.
    ipcMain.handle('cancel-launch', () => {
        const beforeSpawn = requests.preparing();
        requests.cancel();
        return cancelLaunch({ beforeSpawn });
    });
    // Running game: the active session + switching back, for the home screen's "BACK" item.
    ipcMain.handle('get-active-session', () => getActiveSession());
    // `{ strict: true }`: the renderer's own attempt (a game back in front of the launcher), launch-session.js `activate`.
    ipcMain.handle('resume-active-session', (event, opts) => resumeActiveSession({ strict: plainObject(opts) && opts.strict === true }));
    return h;
}

module.exports = { createLaunchHandlers, registerLaunchIpc };
