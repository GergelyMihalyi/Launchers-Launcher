// @ts-check
'use strict';

// The ONE launched child the launch state machine tracks: spawns it with the session env and turns its `spawn` / `error` /
// `close` events into the controller's callbacks — ignoring the events of a stale child (one a newer launch replaced). Node always
// emits `spawn` or `error` right after the call, so no watchdog waits for them. A quick exit with an error code is reported with its likely reason. A native program starts in its own systemd scope
// (`scopeLaunch`, ./launch-scope.js — the same PID). Background: docs/dev/launching.md#the-launch-state-machine

const launchErrors = require('./launch-errors.js');
const { flatpakRunAppId } = require('../flatpak/flatpak-parse.js');

/** @typedef {{ appId: string, cmd: string, args: string[] }} ChildLaunch what was started — for the logs, the errors and the recheck */

/**
 * @param {Object} deps
 * @param {typeof import('child_process').spawn} deps.spawn
 * @param {() => NodeJS.ProcessEnv} deps.childEnv the session env every child starts with
 * @param {boolean} deps.debugChild log the child's stdout/stderr
 * @param {(msg: string) => void} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {(appId: string) => Promise<boolean|null>} deps.isFlatpakInstalled to find the reason of a quick exit
 * @param {(flatpakId: string) => Promise<boolean>} deps.killFlatpakApp for `stop()`
 * @param {(delayMs?: number) => void} deps.onReturn the launcher should come back (the child failed or ended); `delayMs` as given
 * @param {(cmd: string, args: string[]) => void} deps.onTargetFailed a launch failed at once (spawn error / quick exit)
 * @param {(launch: { appId: string, cmd: string, args: string[], envPath?: string }) => { cmd: string, args: string[], unit: string|null }}
 *   [deps.scopeLaunch] what to spawn for a launch (./launch-scope.js `wrap`); default: the launch as is
 * @param {{ quickExitMs: number }} deps.timings
 * @param {() => number} deps.now the monotonic clock
 */
function createLaunchChild(deps) {
    const { spawn, childEnv, debugChild, log, sendToRenderer, isFlatpakInstalled, killFlatpakApp, onReturn, onTargetFailed, timings: T, now } = deps;
    /** @type {NonNullable<typeof deps.scopeLaunch>} */
    const scopeLaunch = deps.scopeLaunch || ((l) => ({ cmd: l.cmd, args: l.args, unit: null }));

    // `runningChild` is only tracked (for the stale-event guard and `stop()`) — it is NOT killed when the launcher quits (lost game
    // progress is worse than an orphan process).
    /** @type {import('child_process').ChildProcess | null} */
    let runningChild = null;
    let killRequested = false;
    /** @type {{ cmd: string, args: string[] } | null} the latest launch (for the flatpak ID of `stop()` / the force close) */
    let activeLaunch = null;

    // If a NEW `start()` overwrote `runningChild` meanwhile (e.g. a slowly closing earlier wrapper process still sends 'error' after it),
    // this is NO LONGER the current session — bringing the launcher back would wrongly close the OTHER, actually running game.
    /** @param {import('child_process').ChildProcess} child @param {Error} err @param {ChildLaunch} launch */
    function onChildError(child, err, { appId, cmd, args }) {
        if (runningChild !== child) { log(`Spawn error (stale session): ${err.message}`); return; }
        runningChild = null;
        log(`Spawn error: ${err.message}`);
        onReturn();
        sendToRenderer('app-error', { appId, ...launchErrors.spawnErrorInfo(err, cmd) });
        onTargetFailed(cmd, args);
    }

    // Same stale-session guard as in `onChildError`.
    /**
     * @param {import('child_process').ChildProcess} child
     * @param {{ code: number|null, signal: NodeJS.Signals|null, elapsedMs: number }} exit
     * @param {ChildLaunch} launch
     */
    function onChildClose(child, { code, signal, elapsedMs }, launch) {
        if (runningChild !== child) { log(`Closed (stale session), code: ${code}, signal: ${signal}`); return; }
        runningChild = null;
        log(`Closed, code: ${code}, signal: ${signal}`);
        onReturn();
        if (launchErrors.isQuickFailure({ code, signal, elapsedMs, quickExitMs: T.quickExitMs, killRequested })) {
            reportQuickExit(launch, { code, elapsedMs });
            onTargetFailed(launch.cmd, launch.args);
        }
    }

    // Quick exit with an error code → find the likely reason (is the flatpak installed) + `app-error`.
    // Async (flatpak info), best effort — bringing the launcher back does not depend on it.
    /** @param {ChildLaunch} launch @param {{ code: number|null, elapsedMs: number }} exit */
    async function reportQuickExit({ appId, cmd, args }, { code, elapsedMs }) {
        let flatpakInstalled = null;
        const appIdFlatpak = cmd === 'flatpak' ? flatpakRunAppId(args) : null;
        if (appIdFlatpak) {
            try { flatpakInstalled = await isFlatpakInstalled(appIdFlatpak); } catch (err) { flatpakInstalled = null; }
        }
        const info = launchErrors.quickExitInfo({ cmd, args, code, flatpakInstalled });
        log(`Launch failed (${appId}): ${info.error} — after ${elapsedMs} ms`);
        sendToRenderer('app-error', { appId, ...info });
    }

    /**
     * Spawns the launch; `env` goes on top of the child's env, `onSpawned(pid)` runs when the process did start. A `spawn` that THROWS (Node
     * throws instead of an 'error' event for an invalid argument — a NUL byte in a path / env value — and for E2BIG / ENOMEM) is the
     * same failed start: the launcher comes back with the error, `null` is returned. Not a sign of a removed program: no recheck.
     * @param {{ appId: string, cmd: string, args: string[], env?: Record<string, string>, onSpawned: (pid: number | undefined) => void }} launch
     * @returns {import('child_process').ChildProcess | null}
     */
    function start({ appId, cmd, args, env, onSpawned }) {
        activeLaunch = { cmd, args };
        let child;
        try {
            const childEnvAll = env ? { ...childEnv(), ...env } : childEnv();
            // `activeLaunch` / the errors keep the program's own cmd + args — the scope only changes what is spawned
            const spec = scopeLaunch({ appId, cmd, args, envPath: childEnvAll.PATH });
            if (spec.unit) log(`Launch scope: ${spec.unit}`);
            child = spawn(spec.cmd, spec.args, {
                stdio: ['ignore', debugChild ? 'pipe' : 'ignore', debugChild ? 'pipe' : 'ignore'],
                env: childEnvAll,
            });
        } catch (err) {
            runningChild = null;
            log(`Spawn threw: ${err.message}`);
            onReturn();
            sendToRenderer('app-error', { appId, ...launchErrors.spawnErrorInfo(err, cmd) });
            return null;
        }
        runningChild = child;
        killRequested = false;
        const spawnedAt = now();
        const launch = { appId, cmd, args };
        if (debugChild && child.stdout && child.stderr) {
            child.stdout.on('data', (d) => log(`[stdout] ${String(d).trimEnd()}`));
            child.stderr.on('data', (d) => log(`[stderr] ${String(d).trimEnd()}`));
        }
        child.on('spawn', () => {
            log(`Spawned OK, PID: ${child.pid}`);
            onSpawned(child.pid);
        });
        child.on('error', (err) => onChildError(child, err, launch));
        child.on('close', (code, signal) => onChildClose(child, { code, signal, elapsedMs: now() - spawnedAt }, launch));
        return child;
    }

    // Stops OUR child if it is still alive (flatpak: `flatpak kill` — killing the `flatpak run` wrapper does not necessarily stop the app
    // inside the sandbox; otherwise SIGTERM). Because `runningChild` is reset, its later 'close' is a stale one: no second return. → killed?
    async function stop() {
        const child = runningChild;
        const launch = activeLaunch;
        let killed = false;
        if (child && child.exitCode == null && child.signalCode == null) {
            killRequested = true; // the 137/SIGTERM exit must not count as a "failed launch"
            runningChild = null;
            try {
                const flatpakId = launch && launch.cmd === 'flatpak' ? flatpakRunAppId(launch.args) : null;
                killed = flatpakId ? await killFlatpakApp(flatpakId) : child.kill('SIGTERM');
            } catch (err) {
                log(`Cancel launch error: ${err.message}`);
            }
        }
        return !!killed;
    }

    return {
        start,
        stop,
        // for the PS + Select force close (lib/launch/launch-force-close.js): its target + the "not a failed launch" mark
        current: () => ({ child: runningChild, launch: activeLaunch }),
        markKillRequested: () => { killRequested = true; },
        // Its session was closed for a new launch (launch-controller.js `closeOpenSession`): its later events are stale ones.
        detach: () => { runningChild = null; },
    };
}

module.exports = { createLaunchChild };
