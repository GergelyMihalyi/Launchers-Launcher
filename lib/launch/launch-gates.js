// @ts-check
'use strict';

// The gates a game launch passes before its spawn (lib/ipc/launch-ipc.js, lib/launch/emulator-game-launch.js): each answers "may the
// spawn go now", and a "no" reaches the renderer — an `app-error` (`rejectLaunch`) or the `launcher-restart-needed` question.
// Background: docs/dev/launching.md "Launch handlers and argument builders"

/** @typedef {import('../types.js').Launcher} Launcher */

const { fileMissingInfo, fileUnreachableInfo } = require('./launch-errors.js');
const { romFileStatus } = require('./rom-file-check.js');
const { createLauncherClose } = require('./launcher-close.js');
const { processEnvHas: defaultProcessEnvHas, processEnvOf: defaultProcessEnvOf } = require('./running.js');
const { sameFrameGenEnv } = require('../frame-gen/lsfg-vk.js');

/**
 * @param {Object} deps
 * @param {(launcher: Launcher) => Promise<{ running: boolean, pid: number|null }>} deps.isLauncherRunning
 * @param {import('../types.js').Logger} deps.log
 * @param {(channel: string, payload?: unknown) => void} deps.sendToRenderer
 * @param {(p: string, o?: { regularFile?: boolean }) => Promise<import('./rom-file-check.js').RomFileStatus>} [deps.fileStatus]
 *   does the ROM file exist (default lib/launch/rom-file-check.js — outside the main process, with a timeout)
 * @param {(id: string) => Promise<void> | null} [deps.prepareEmulator]   the emulator's starting config before its FIRST launch
 *   (lib/ipc/emu-setup-ipc.js; a Promise ONLY while one is being written, else null — the usual launch stays synchronous; never rejects)
 * @param {(launcher: Launcher) => Promise<boolean>} [deps.closeLauncher]   closes a running launcher (default lib/launch/launcher-close.js)
 * @param {(pid: number|null, env: Record<string, string>) => boolean} [deps.processEnvHas]   does a running launcher already carry the env
 *   (default lib/launch/running.js)
 * @param {(pid: number|null) => (Record<string, string>|null)} [deps.processEnvOf]   a running launcher's env, null = unreadable (default
 *   lib/launch/running.js)
 */
function createLaunchGates(deps) {
    const {
        isLauncherRunning, log, sendToRenderer,
        fileStatus = (p, o) => romFileStatus(p, o), // injectable (tests)
        prepareEmulator = () => null,
        processEnvHas = defaultProcessEnvHas,
        processEnvOf = defaultProcessEnvOf,
    } = deps;
    const closeLauncher = deps.closeLauncher || createLauncherClose({ isLauncherRunning, log }).closeLauncher;

    // Invalid payload of a launch-* handler: log + `app-error` (the renderer's `onAppError` releases
    // `isLaunching` + shows a toast) — instead of hiding for a launch that never starts. `reason` = prose for the log (+ `error` fallback); `errorKey` = renderer i18n key (`err.*`).
    function rejectLaunch(appId, reason, errorKey, params) {
        log(`Launch rejected (${appId}): ${reason}`);
        sendToRenderer('app-error', { appId, error: reason, errorKey, ...(params ? { params } : {}) });
    }

    // Does the ROM/disc image exist — otherwise the emulator would start and exit right away (or get stuck on
    // its own error dialog). Asked outside the main process with a timeout: a sleeping NAS must not freeze the launcher
    // (lib/launch/rom-file-check.js); a check that could not run lets the launch go. See lib/launch/launch-errors.js.
    /**
     * @param {string} appId @param {string} filePath @param {{ regularFile?: boolean }} [o] `regularFile`: a folder of that name = missing
     * @returns {Promise<boolean>} true = rejected
     */
    async function rejectIfMissing(appId, filePath, { regularFile = false } = {}) {
        const status = await fileStatus(filePath, { regularFile });
        if (status === 'ok' || status === 'unknown') return false;
        const info = status === 'missing' ? fileMissingInfo(filePath) : fileUnreachableInfo(filePath);
        rejectLaunch(appId, info.error, info.errorKey, info.params);
        return true;
    }

    // Run `go` once the emulator's starting config is written (only its first launch waits; otherwise synchronously).
    function whenEmulatorReady(id, go) {
        const pending = prepareEmulator(id);
        return pending ? pending.then(go, go) : go();
    }

    // A launcher that passes its env on to the game (Heroic, the registry's `freshEnv` sources): the generated env reaches only a NEW process.
    // `true` = launch: not running, already running WITH that env (started so earlier — `/proc/<pid>/environ`), or closed on the user's
    // confirmation (`closeRunning`; the `launcher-restart-needed` push asks, the same game again within the toast confirms).
    // `exactFrameGen`: the running instance's frame-generation env must be exactly this launch's — a launcher that hands EVERY game the env
    // it was started with (RecompLauncher) would otherwise give a game with frame generation off (or another multiplier) the earlier one.
    // An unreadable env (a flatpak's `flatpak ps` PID does not carry the `--env=` values) does not count as a difference.
    async function freshLauncherReady(launcher, key, appName, req, run, { exactFrameGen = false } = {}) {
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
        if (req.closeRunning !== true) {
            log(`Launch held (${key}): ${label} is already running${otherFrameGen ? ' with another frame generation setting' : ''} — asking to restart it`);
            sendToRenderer('launcher-restart-needed', { appId: key, launcherId: launcher.id, name: label, appName });
            return false;
        }
        if (await closeLauncher(launcher)) return true;
        rejectLaunch(key, `${label} did not close`, 'err.launcherCloseFailed', { name: label });
        return false;
    }

    return { rejectLaunch, rejectIfMissing, whenEmulatorReady, freshLauncherReady };
}

module.exports = { createLaunchGates };
