// @ts-check
'use strict';

// Bodies of the `launch-*` game/launcher launch IPC handlers; `registerLaunchIpc({ ipcMain, … })` registers the channels next
// to them (the pure cmd/args builders: lib/launch/launch-specs.js). The spawn / window-hide state machine stays in lib/launch/launch-controller.js — main injects it as `spawnGame` /
// `switchToRunning`. The module does NOT know Electron / paths / `os`: the caller pre-binds every machine-specific thing
// (launcher list, retroarch core path, steam homedir) in `deps`.

/** @typedef {import('../types.js').Launcher} Launcher */

const { fileMissingInfo, fileUnreachableInfo } = require('../launch/launch-errors.js');
const { romFileStatus } = require('../launch/rom-file-check.js');
const { createGameLaunchEnv } = require('../launch/game-launch-env.js');
const { createLauncherClose } = require('../launch/launcher-close.js');
const { processEnvHas: defaultProcessEnvHas, processEnvOf: defaultProcessEnvOf } = require('../launch/running.js');
const { sameFrameGenEnv } = require('../frame-gen/lsfg-vk.js');
const specs = require('../launch/launch-specs.js');
const {
    steamLaunchSpec, variantExecSpec, findSteamLauncher, steamAppId, heroicGameArgs, heroicMeta, retroarchGameArgs,
    lutrisLaunchSpec, lutrisGameId, emulatorRecentMeta,
} = specs;
const { EMULATOR_REGISTRY } = require('../../shared/launcher-registry.js');
const customRoms = require('../launchers/custom-roms-library.js');
const { splitArchivePath } = require('../launchers/shared/libretro-archive-path.js');
const { requireDeps } = require('./require-deps.js');
const { str, PATH_MAX } = require('../validate.js');
const { gameKey, retroarchRomKey, RETROARCH_LAUNCH_APP_ID } = require('../../shared/game-key.js');

/** The longest game name booked into `usage` (the favorites' text limit). */
const GAME_NAME_MAX = 300;

/**
 * `extra` + the launch payload's shown `name` (validated; a missing one leaves `extra` as it is) — spawnGame books it into the game's
 * `usage` entry, the Playtime view's name for a game no library lookup resolves.
 * @param {{ env?: Record<string, string> } | undefined} extra @param {any} payload
 * @returns {{ env?: Record<string, string>, name?: string } | undefined}
 */
function withName(extra, payload) {
    const name = str(payload && payload.name, GAME_NAME_MAX);
    return name ? { ...(extra || {}), name } : extra;
}

/**
 * @param {Object} deps
 * @param {() => Launcher[]} deps.getLaunchers
 * @param {(appId: string, cmd: string, args: string[], meta?: Object, extra?: { env?: Record<string, string>, name?: string }) => unknown} deps.spawnGame
 * @param {(launcher: Launcher, pid: number|null) => unknown} deps.switchToRunning
 * @param {(launcher: Launcher) => Promise<{ running: boolean, pid: number|null }>} deps.isLauncherRunning
 * @param {(system: string) => (string|null)} deps.corePathForSystem   (pre-bound to the retroarch config root)
 * @param {() => boolean} deps.isSteamRunning   (logging only)
 * @param {import('../types.js').Logger} deps.log
 * @param {(channel: string, payload?: unknown) => void} deps.sendToRenderer
 * @param {(p: string) => Promise<import('../launch/rom-file-check.js').RomFileStatus>} [deps.fileStatus]   does the ROM file exist
 *   (default lib/launch/rom-file-check.js — outside the main process, with a timeout)
 * @param {() => any[]} [deps.getCustomGameSources]   the custom ROM-folder sources
 * @param {(key: string) => string} [deps.getLaunchOption]   the game's launch options (`gameLaunchOptions`, lib/launch/launch-options.js)
 * @param {Array<(key: string) => Record<string, string>>} [deps.launchEnvs]   the game's generated env per feature (frame generation,
 *   MangoHud — lib/ipc/ipc-groups.js `launchEnvs`)
 * @param {(key: string) => Promise<Record<string, string>>} [deps.fpsCapEnv]   the base-FPS cap of a PC game with frame generation
 *   (lib/ipc/frame-gen-ipc.js)
 * @param {(appid: string) => Promise<void>} [deps.prepareSteamGame]   writes the Steam game's env file for the launch-option wrapper
 *   (lib/ipc/steam-env-ipc.js `prepareGame`; never throws)
 * @param {(id: string) => Promise<void> | null} [deps.prepareEmulator]   the emulator's starting config before its FIRST launch
 *   (lib/ipc/emu-setup-ipc.js; a Promise ONLY while one is being written, else null — the usual launch stays synchronous; never rejects)
 * @param {(launcher: Launcher) => Promise<boolean>} [deps.closeLauncher]   closes a running launcher (default lib/launch/launcher-close.js)
 * @param {(pid: number|null, env: Record<string, string>) => boolean} [deps.processEnvHas]   does a running launcher already carry the env
 *   (default lib/launch/running.js)
 * @param {(pid: number|null) => (Record<string, string>|null)} [deps.processEnvOf]   a running launcher's env, null = unreadable (default
 *   lib/launch/running.js)
 * @param {Record<string, any>} deps.emulatorSources   descriptor of the registry emulators (lib/launchers/emulator-sources/)
 *   — every registry source launches by its `launch` field (path form, or the id form of the `idLaunch` ones)
 */
function createLaunchHandlers(deps) {
    const {
        getLaunchers, spawnGame, switchToRunning, isLauncherRunning,
        corePathForSystem, isSteamRunning, log, sendToRenderer,
        fileStatus = (p) => romFileStatus(p), // injectable (tests)
        getCustomGameSources = () => [],
        getLaunchOption = () => '',
        launchEnvs = [],
        fpsCapEnv = async () => ({}),
        prepareSteamGame = async () => {},
        prepareEmulator = () => null,
        processEnvHas = defaultProcessEnvHas,
        processEnvOf = defaultProcessEnvOf,
        emulatorSources,
    } = deps;
    const closeLauncher = deps.closeLauncher || createLauncherClose({ isLauncherRunning, log }).closeLauncher;
    requireDeps(deps, ['getLaunchers', 'spawnGame', 'switchToRunning', 'isLauncherRunning', 'corePathForSystem', 'isSteamRunning', 'log', 'sendToRenderer', 'emulatorSources'], 'createLaunchHandlers');

    // Invalid payload of a launch-* handler: log + `app-error` (the renderer's `onAppError` releases
    // `isLaunching` + shows a toast) — instead of the silent "hides, then the spawn watchdog brings it back
    // 6-8 s later". `reason` = prose for the log (+ `error` fallback); `errorKey` = renderer i18n key (`err.*`).
    const findLauncher = (id) => getLaunchers().find((l) => l.id === id);

    function rejectLaunch(appId, reason, errorKey, params) {
        log(`Launch rejected (${appId}): ${reason}`);
        sendToRenderer('app-error', { appId, error: reason, errorKey, ...(params ? { params } : {}) });
    }

    // Does the ROM/disc image exist — otherwise the emulator would start and exit right away (or get stuck on
    // its own error dialog). Asked outside the main process with a timeout: a sleeping NAS must not freeze the launcher
    // (lib/launch/rom-file-check.js); a check that could not run lets the launch go. See lib/launch/launch-errors.js.
    /** @param {string} appId @param {string} filePath @returns {Promise<boolean>} true = rejected */
    async function rejectIfMissing(appId, filePath) {
        const status = await fileStatus(filePath);
        if (status === 'ok' || status === 'unknown') return false;
        const info = status === 'missing' ? fileMissingInfo(filePath) : fileUnreachableInfo(filePath);
        rejectLaunch(appId, info.error, info.errorKey, info.params);
        return true;
    }

    // The game's saved launch options + frame-generation env built into the spawn command (lib/launch/game-launch-env.js).
    const withLaunchOptions = createGameLaunchEnv({ getLaunchOption, envProviders: launchEnvs, log });

    // Run `go` once the emulator's starting config is written (only its first launch waits; otherwise synchronously).
    function whenEmulatorReady(id, go) {
        const pending = prepareEmulator(id);
        return pending ? pending.then(go, go) : go();
    }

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
            await whenEmulatorReady(appId, () => spawnGame(appId, launcher.cmd, launcher.args));
        }
    }

    // RetroArch: `path` is the ROM path of the chosen .lpl entry, `system` picks the installed core from it
    // (lib/launchers/retroarch-library.js `SYSTEM_CORES`).
    async function launchRetroarchGame(payload) {
        const p = payload || {};
        const system = str(p.system);
        const romPath = str(p.path, PATH_MAX);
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
        // RetroArch's `content_history.lpl` at read time.
        const spec = variantExecSpec(findLauncher('retroarch'), retroarchGameArgs(core, romPath));
        // Options of RetroArch ROMs are keyed by path (the playlist label is not in the payload): `retroarch-rom:<path>`.
        const run = withLaunchOptions(retroarchRomKey(romPath), spec, romPath);
        spawnGame(RETROARCH_LAUNCH_APP_ID, run.cmd, run.args, undefined, run.extra);
    }

    // Steam: the URL goes to the (running) client, so no env reaches the game this way — it gets it from the env file its launch-option
    // wrapper reads, written right here (lib/ipc/steam-env-ipc.js).
    async function launchSteamGame(payload) {
        const appid = steamAppId(payload);
        if (!appid) {
            rejectLaunch('steam-game', 'Missing Steam appid', 'err.steamMissingAppid');
            return;
        }
        await prepareSteamGame(appid);
        const spec = steamLaunchSpec(findSteamLauncher(getLaunchers()), appid);
        log(`Starting Steam game (${spec.cmd}): appid ${appid} (Steam running: ${isSteamRunning()})`);
        spawnGame(gameKey('steam', appid), spec.cmd, spec.args, undefined, withName(undefined, payload));
    }

    // Heroic: the game's frame generation / MangoHud env goes to the NEW Heroic process (`--env=` for the flatpak), which passes its own
    // env on to the game. A Heroic that is already running would only get the deep link — `freshLauncherReady`.
    async function launchHeroicGame(payload) {
        const p = payload || {};
        const appName = str(p.appName);
        const runner = str(p.runner, 40);
        const { name, cover } = p;
        const key = gameKey('heroic', appName || '?');
        if (!appName || !runner) {
            rejectLaunch(key, 'Missing appName or runner', 'err.heroicMissingArgs');
            return;
        }
        const launcher = findLauncher('heroic');
        const spec = variantExecSpec(launcher, heroicGameArgs(appName, runner));
        /** @type {Record<string, string>} */
        let capEnv = {};
        try { capEnv = await fpsCapEnv(key); } catch (err) { log(`FPS cap error (${key}): ${err.message}`); }
        const run = withLaunchOptions(key, spec, null, { userOptions: false, extraEnv: capEnv });
        if (run.generated && launcher && !(await freshLauncherReady(launcher, key, appName, p, run))) return;
        spawnGame(key, run.cmd, run.args, heroicMeta(appName, runner, name, cover), withName(run.extra, p));
    }

    // A launcher that passes its env on to the game (Heroic, the registry's `freshEnv` sources): the generated env reaches only a NEW process.
    // `true` = launch: not running, already running WITH that env (started so earlier — `/proc/<pid>/environ`), or closed on the user's
    // confirmation (`closeRunning`; the `launcher-restart-needed` push asks, the same game again within the toast confirms).
    // `exactFrameGen`: the running instance's frame-generation env must be exactly this launch's — a launcher that hands EVERY game the env
    // it was started with (RecompLauncher) would otherwise give a game with frame generation off (or another multiplier) the earlier one.
    // An unreadable env (a flatpak's `flatpak ps` PID does not carry the `--env=` values) does not count as a difference.
    async function freshLauncherReady(launcher, key, appName, p, run, { exactFrameGen = false } = {}) {
        const label = launcher.name || launcher.id;
        let status = { running: false, pid: null };
        try { status = await isLauncherRunning(launcher); } catch (err) { log(`Running-check error (${launcher.id}): ${err.message}`); }
        if (!status.running) return true;
        const env = run.extra && run.extra.env;
        const instanceEnv = exactFrameGen ? processEnvOf(status.pid) : null;
        const otherFrameGen = !!instanceEnv && !sameFrameGenEnv(instanceEnv, env);
        if (!otherFrameGen) {
            if (!run.generated) return true;
            if (env && processEnvHas(status.pid, env)) {
                log(`Launch (${key}): the running ${label} already has the generated env`);
                return true;
            }
        }
        if (p.closeRunning !== true) {
            log(`Launch held (${key}): ${label} is already running${otherFrameGen ? ' with another frame generation setting' : ''} — asking to restart it`);
            sendToRenderer('launcher-restart-needed', { appId: key, launcherId: launcher.id, name: label, appName });
            return false;
        }
        if (await closeLauncher(launcher)) return true;
        rejectLaunch(key, `${label} did not close`, 'err.launcherCloseFailed', { name: label });
        return false;
    }

    function launchLutrisGame(payload) {
        const id = lutrisGameId(payload);
        if (id === undefined || id === null || id === '') {
            rejectLaunch('lutris-game', 'Missing Lutris game id', 'err.lutrisMissingId');
            return;
        }
        const lutrisLauncher = getLaunchers().find((l) => l.id === 'lutris');
        const spec = lutrisLaunchSpec(lutrisLauncher, id);
        spawnGame(gameKey('lutris', id), spec.cmd, spec.args, undefined, withName(undefined, payload));
    }

    // SHARED launch of the id-based sources (the registry's `idLaunch`: RPCS3 title ID, RecompLauncher recomp id) — by the descriptor's
    // `launch` { idParam, maxLen, valid?, spec(launcher, id), missingReason, errorKey }: the program resolves the id itself, the spawn
    // follows the ADDED launcher's variant (native AppImage OR flatpak). No `meta`: their "recently played" is derived from the program's
    // own data at read time; no launch options (path-based). A `freshEnv` source gets the generated env (frame generation, MangoHud) on the
    // program's process — checked against a running instance even when this game generates none (its frame generation must match) —
    // unless its descriptor holds it back (`launch.envBlocked(id)`: RecompLauncher will ask for the game's setup first).
    async function launchIdEmulatorGame(entry, launch, payload) {
        const kind = entry.id;
        const p = payload || {};
        const id = str(p[launch.idParam], launch.maxLen);
        if (!id || (launch.valid && !launch.valid(id))) {
            rejectLaunch(`${kind}-game`, launch.missingReason, launch.errorKey);
            return;
        }
        const key = gameKey(kind, id);
        const launcher = findLauncher(kind);
        const spec = launch.spec(launcher, id);
        if (!entry.freshEnv) {
            spawnGame(key, spec.cmd, spec.args, undefined, withName(undefined, p));
            return;
        }
        const blocked = launch.envBlocked ? launch.envBlocked(id) : '';
        if (blocked) log(`Launch (${key}): without its per-game env (frame generation, MangoHud), reason: ${blocked}`);
        const run = blocked
            ? { cmd: spec.cmd, args: spec.args, extra: undefined, generated: false }
            : withLaunchOptions(key, spec, null, { userOptions: false });
        if (launcher && !(await freshLauncherReady(launcher, key, id, p, run, { exactFrameGen: true }))) return;
        spawnGame(key, run.cmd, run.args, undefined, withName(run.extra, p));
    }

    // SHARED launch of the path-based emulators — by the descriptor's `launch` field (lib/launchers/emulator-sources/):
    // `path` is required → the stable id via `launch.gameId` (the SAME library helper as when building the list, so a
    // favorite / recently played entry WITHOUT an `id` can be relaunched too) → `spawnGame`.
    async function launchPathEmulatorGame(entry, launch, payload) {
        const kind = entry.id;
        const p = payload || {};
        if (!str(p.path, PATH_MAX)) {
            rejectLaunch(`${kind}-game`, launch.missingReason, `err.${kind}MissingPath`);
            return;
        }
        if (await rejectIfMissing(`${kind}-game`, p.path)) return;
        const id = launch.gameId(p);
        const flatpakArgs = launch.args(p);
        const exec = variantExecSpec(findLauncher(kind), flatpakArgs);
        const meta = emulatorRecentMeta(entry, id, p);
        const key = gameKey(kind, id);
        const run = withLaunchOptions(key, exec, p.path);
        return whenEmulatorReady(kind, () => spawnGame(key, run.cmd, run.args, meta, withName(run.extra, p)));
    }

    // The SHARED `launch-emulator-game` { source, ...params } IPC: `source` is whitelisted against the registry
    // emulators, the descriptor's `launch` field launches (id form for the `idLaunch` ones, path form for the rest). Unknown
    // source → `app-error`, no spawn.
    function launchEmulatorGame(payload) {
        const p = payload || {};
        const source = p.source;
        const entry = typeof source === 'string' ? EMULATOR_REGISTRY.find((e) => e.id === source) : null;
        const launch = entry && emulatorSources[source] && emulatorSources[source].launch;
        if (!launch) {
            rejectLaunch('emulator-game', `Unknown emulator source: ${JSON.stringify(source)}`, 'err.unknownGameSource');
            return;
        }
        if (entry.idLaunch) return launchIdEmulatorGame(entry, launch, p).catch((err) => log(`${entry.name} launch error: ${err.message}`));
        return launchPathEmulatorGame(entry, launch, p);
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
        if (await rejectIfMissing('custom-game', romPath)) return;
        if (!customRoms.isRomInSource(source, romPath)) {
            rejectLaunch('custom-game', `The file is not in the configured ROM folder: ${romPath}`, 'err.customOutsideSource');
            return;
        }
        const launcher = findLauncher(launcherId);
        if (!launcher) {
            rejectLaunch('custom-game', `The launcher is no longer added: ${launcherId}`, 'err.customNoSource');
            return;
        }
        const id = customRoms.customGameId(launcherId, romPath);
        const args = [...(launcher.args || []), ...customRoms.buildCustomGameArgs(source.argsTemplate, romPath)];
        const key = gameKey('custom', id);
        const run = withLaunchOptions(key, { cmd: launcher.cmd, args }, romPath);
        spawnGame(key, run.cmd, run.args, customRoms.customGameMeta(launcherId, id, name, romPath), withName(run.extra, payload));
    }

    return {
        launchApp, launchRetroarchGame, launchSteamGame, launchHeroicGame, launchLutrisGame,
        launchEmulatorGame, launchCustomGame, rejectLaunch,
    };
}

/**
 * The `launch-*` channels + cancelling a launch + the running session.
 * @param {Parameters<typeof createLaunchHandlers>[0] & {
 *   ipcMain: import('../types.js').IpcMainLike,
 *   cancelLaunch: () => Promise<{ killed: boolean }>,
 *   getActiveSession: () => ({ appId: string, name: string, cover: string|null } | null),
 *   resumeActiveSession: () => Promise<{ ok: boolean, activated: boolean }> }} deps
 */
function registerLaunchIpc(deps) {
    const { ipcMain, cancelLaunch, getActiveSession, resumeActiveSession } = deps;
    requireDeps(deps, ['ipcMain', 'cancelLaunch', 'getActiveSession', 'resumeActiveSession'], 'registerLaunchIpc');
    const h = createLaunchHandlers(deps);
    ipcMain.on('launch-app', (event, appId) => h.launchApp(appId));
    ipcMain.on('launch-retroarch-game', (event, payload) => h.launchRetroarchGame(payload));
    ipcMain.on('launch-steam-game', (event, payload) => h.launchSteamGame(payload));
    ipcMain.on('launch-heroic-game', (event, payload) => { h.launchHeroicGame(payload).catch((err) => deps.log(`Heroic launch error: ${err.message}`)); });
    ipcMain.on('launch-lutris-game', (event, payload) => h.launchLutrisGame(payload));
    // SHARED launch of the registry emulators: { source, ...params }.
    ipcMain.on('launch-emulator-game', (event, payload) => h.launchEmulatorGame(payload));
    // Game of a custom ROM-folder source.
    ipcMain.on('launch-custom-game', (event, payload) => h.launchCustomGame(payload));
    // Cancel a launch on the loading screen (hold ○): `{ killed }` — the launcher comes back.
    ipcMain.handle('cancel-launch', () => cancelLaunch());
    // Running game: the active session + switching back, for the home screen's "BACK" item.
    ipcMain.handle('get-active-session', () => getActiveSession());
    ipcMain.handle('resume-active-session', () => resumeActiveSession());
    return h;
}

// The pure spec builders (lib/launch/launch-specs.js) are re-exported: main and the tests import them from here.
module.exports = { createLaunchHandlers, registerLaunchIpc, ...specs };
