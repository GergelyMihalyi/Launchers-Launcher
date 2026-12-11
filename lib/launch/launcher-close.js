// @ts-check
'use strict';

// Closes an already running launcher (not a game) before a launch that needs a FRESH instance of it: Heroic hands a game launch over to
// its running process, so the env of frame generation / MangoHud given to the new `flatpak run` would be lost. The same two steps as the
// controller force close (lib/launch/force-close.js): SIGTERM to the launcher's processes (inside the sandbox for a flatpak), and what is
// still running after `LAUNCHER_CLOSE_GRACE_MS` gets the hard stop. Only on the user's confirmation (a game running inside it closes too).
// Never throws. Background: docs/dev/launching.md#heroic-with-frame-generation-or-mangohud

const flatpak = require('../flatpak/flatpak-cli.js');
const { flatpakRunAppId } = require('../flatpak/flatpak-parse.js');
const { createForceClose } = require('./force-close.js');
const { LAUNCHER_CLOSE_GRACE_MS, LAUNCHER_CLOSE_KILL_MS, LAUNCHER_CLOSE_POLL_MS } = require('../timings.js');

/**
 * @param {Object} deps
 * @param {(launcher: import('../types.js').Launcher) => Promise<{ running: boolean, pid: number|null }>} deps.isLauncherRunning
 * @param {(msg: string) => void} deps.log
 * @param {ReturnType<typeof createForceClose>} [deps.forceClose] for tests
 * @param {(ms: number) => Promise<void>} [deps.sleep] for tests
 * @param {() => number} [deps.now] monotonic ms, for tests
 */
function createLauncherClose(deps) {
    const {
        isLauncherRunning, log,
        forceClose = createForceClose({ log, listFlatpakSandboxes: flatpak.listFlatpakSandboxes, killFlatpakApp: flatpak.killFlatpakApp }),
        sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
        now = () => performance.now(),
    } = deps;

    async function stillRunning(launcher) {
        try {
            return (await isLauncherRunning(launcher)).running;
        } catch {
            return false;
        }
    }

    /** @returns {Promise<boolean>} gone within `ms` */
    async function waitGone(launcher, ms) {
        const end = now() + ms;
        while (now() < end) {
            await sleep(LAUNCHER_CLOSE_POLL_MS);
            if (!(await stillRunning(launcher))) return true;
        }
        return false;
    }

    /**
     * @param {import('../types.js').Launcher} launcher
     * @returns {Promise<boolean>} not running any more (also when it was not running at all)
     */
    async function closeLauncher(launcher) {
        let status;
        try {
            status = await isLauncherRunning(launcher);
        } catch {
            return true;
        }
        if (!status.running) return true;
        const flatpakId = launcher.cmd === 'flatpak' ? flatpakRunAppId(launcher.args) : null;
        if (!flatpakId && !status.pid) return false;
        const pid = status.pid || -1;
        log(`Closing the running ${launcher.name || launcher.id} for a fresh launch`);
        const step = await forceClose.terminate({ pid, flatpakId });
        if (await waitGone(launcher, LAUNCHER_CLOSE_GRACE_MS)) return true;
        await forceClose.forceKill({ pid, flatpakId, targets: step.targets, childAlive: true });
        const gone = await waitGone(launcher, LAUNCHER_CLOSE_KILL_MS);
        if (!gone) log(`${launcher.name || launcher.id} did not close`);
        return gone;
    }

    return { closeLauncher };
}

module.exports = { createLauncherClose };
