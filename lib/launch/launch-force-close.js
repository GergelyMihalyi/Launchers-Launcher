// @ts-check
'use strict';

// The launch controller's controller force close of ANY launched app (PS + Select held — lib/evdev/evdev-pads.js `onHoldCombo`): picks OUR
// spawned, still running process (never Steam), SIGTERMs it and schedules the hard stop after `forceCloseGraceMs`; the processes
// themselves are lib/launch/force-close.js's. Background: docs/dev/launching.md#force-close-combo-ps--select

const { isSteamLauncher } = require('../launchers/steam-library.js');
const { flatpakRunAppId } = require('../flatpak/flatpak-parse.js');

/**
 * @param {Object} deps
 * @param {() => { child: any, launch: { cmd: string, args: string[] } | null }} deps.current   our spawned child + the latest spawnGame
 * @param {() => void} deps.onKillRequested   the SIGTERM/137 exit must not count as a "failed launch"
 * @param {ReturnType<typeof import('./force-close.js').createForceClose> | null} deps.forceClose   lib/launch/force-close.js (null = unavailable)
 * @param {(msg: string) => void} deps.log
 * @param {{ forceCloseGraceMs: number }} deps.timings
 */
function createLaunchForceClose(deps) {
    const { current, onKillRequested, forceClose, log, timings: T } = deps;

    // The launcher window is behind the game meanwhile (its renderer parks the pad input) or hidden (its renderer loop stops) — so the hold is
    // detected in MAIN (evdev), not in the renderer. The ONLY controller exit for an app without its own (melonDS) — no per-emulator exception.
    // Target = OUR spawned, still running process (`runningChild`): flatpak → the processes in its sandbox, native → the process tree.
    // SIGTERM first (the app may save), the hard stop after `forceCloseGraceMs` — see lib/launch/force-close.js. The return to the
    // launcher is the usual `child.on('close')` → `scheduleBringToFront()` path. NOT for Steam (the `steam` wrapper exits right away,
    // and closing the Steam client itself is not wanted — user decision 2026-12-02), nor for a launcher we only switched to
    // (`switchToRunning`, no child of ours). `{ ok, reason? }`.
    // `pending`: from the SIGTERM until the hard stop ran — set BEFORE the first await, so a second hold arriving meanwhile (one pad seen
    // as two evdev nodes: Steam Input, InputPlumber) is ignored instead of a second SIGTERM round and a second timer.
    let pending = false;

    async function forceCloseSession() {
        const { child, launch } = current();
        if (!child || !launch || child.exitCode != null || child.signalCode != null) {
            log('Force close (PS + Select): no running app launched by the launcher');
            return { ok: false, reason: 'none' };
        }
        if (isSteamLauncher({ cmd: launch.cmd, args: launch.args })) {
            log('Force close (PS + Select): skipped — Steam is not force closed');
            return { ok: false, reason: 'steam' };
        }
        if (pending || !forceClose) return { ok: false, reason: pending ? 'pending' : 'unavailable' };
        pending = true;
        const flatpakId = launch.cmd === 'flatpak' ? flatpakRunAppId(launch.args) : null;
        onKillRequested(); // the SIGTERM/137 exit must not count as a "failed launch"
        log(`Force close (PS + Select): ${flatpakId || launch.cmd} (pid ${child.pid}), hard stop after ${T.forceCloseGraceMs} ms`);
        let targets = [];
        try {
            ({ targets } = await forceClose.terminate({ pid: child.pid, flatpakId }));
        } catch (err) {
            log(`Force close error: ${err.message}`);
        }
        setTimeout(() => {
            pending = false;
            const childAlive = child.exitCode == null && child.signalCode == null;
            forceClose.forceKill({ pid: child.pid, flatpakId, targets, childAlive })
                .catch((err) => log(`Force close error: ${err.message}`));
        }, T.forceCloseGraceMs);
        return { ok: true };
    }

    return { forceCloseSession };
}

module.exports = { createLaunchForceClose };
