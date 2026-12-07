// @ts-check
'use strict';

// The main process's startup decisions that must run BEFORE `app.whenReady()` (section 1 of main.js): the safe mode, the GPU, the screen
// reader switch, the graphics platform (Wayland / X11) and the autoplay policy — each logged in place. One call from main.js; the results
// (`safeMode`, `gpu`, `ozone`) are used by the later sections. Background: docs/dev/infrastructure.md#stability-safe-mode-fatal-errors-gpu-fallback
//
// The graphics platform MATTERS: never decide from env variables (XDG_SESSION_TYPE/WAYLAND_DISPLAY) — the systemd --user watcher does not
// reliably inherit them (instant SIGSEGV on every start). `pickOzonePlatform()` decides from the existence of the Wayland SOCKET; manual
// override: `LAUNCHERS_LAUNCHER_OZONE=wayland|x11`. The `package.json` `start` script deliberately has no `--ozone-platform` (`bin/start.sh` +
// `bin/start-plan.js` pass the same decision on the CLI — the switch here is too late for Chromium's own choice, it only keeps the two in step).

const safeModeLib = require('./safe-mode.js');
const gpuFallback = require('./gpu-fallback.js');
const { pickOzonePlatform } = require('./ozone-platform.js');
const { desktopEnv } = require('../desktop-env.js');

/**
 * @param {Object} deps
 * @param {{ disableHardwareAcceleration: () => void, commandLine: { appendSwitch: (name: string, value?: string) => void } }} deps.app
 * @param {(msg: string) => void} deps.log
 * @param {{ screenReader?: boolean }} deps.feedback the `feedback` preference (lib/prefs.js)
 * @param {NodeJS.ProcessEnv} [deps.env]
 */
function applyEarlySwitches({ app, log, feedback, env = process.env }) {
    // Safe mode: if none of the previous starts reached the "healthy" point (or `LAUNCHERS_LAUNCHER_SAFE=1`), skip everything that changes
    // the machine state / starts heavy I/O (output switch, CEC, warmup, evdev).
    const safeMode = safeModeLib.beginStartup();
    if (safeMode.safe) {
        const why = safeMode.reason === 'env' ? 'LAUNCHERS_LAUNCHER_SAFE=1'
            : safeMode.reason === 'renderer' ? 'repeated renderer crashes'
                : `${safeMode.prevCount} unfinished starts in a row`;
        log(`SAFE MODE (${why}) — output switch/CEC/warmup/evdev skipped`);
    }

    // GPU: software rendering in safe mode, with `LAUNCHERS_LAUNCHER_DISABLE_GPU=1`, or after an earlier GPU failure (on the same Electron +
    // Mesa signature).
    const gpu = gpuFallback.decideAtStartup({ safe: safeMode.safe, electronVersion: process.versions.electron, log });
    if (gpu.disabled) app.disableHardwareAcceleration();

    // Screen reader: on Linux Electron's `setAccessibilitySupportEnabled` has no effect — this switch is the fallback; it takes effect on
    // the NEXT start.
    if (feedback && feedback.screenReader === true) app.commandLine.appendSwitch('force-renderer-accessibility');

    const ozone = pickOzonePlatform();
    if (ozone.display && !env.DISPLAY) env.DISPLAY = ozone.display;
    app.commandLine.appendSwitch('ozone-platform', ozone.platform);
    log(`[ozone] ${ozone.platform} — ${ozone.reason}`);
    log(`[desktop] ${desktopEnv()} (XDG_CURRENT_DESKTOP=${env.XDG_CURRENT_DESKTOP || '-'})`);

    // The navigation blips (Web Audio) play on gamepad buttons, which Chromium does not always treat as a "user gesture" — without this the
    // AudioContext could stay suspended.
    app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

    return { safeMode, gpu, ozone };
}

module.exports = { applyEarlySwitches };
