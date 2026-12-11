// @ts-check
'use strict';

// Bodies of the "TV mode / CEC" IPC handlers; `registerTvModeIpc({ ipcMain, … })` registers the channels next to them. The
// module does not know Electron's `app` — the caller passes the `app.quit()` needed at the end of `exit-tv-mode` as a `quit()`
// callback (the `getWindow()` pattern of `lib/launch/launch-controller.js`).

const { withTimeout } = require('../exec.js');
const { CEC_STANDBY_TIMEOUT_MS } = require('../timings.js');
const { requireDeps } = require('./require-deps.js');
const { arrayOf, flatpakAppId } = require('../validate.js');
const { nativeProcessName } = require('../sidecars/tv-mode-enter.js');

// A renderer-sent `closeNative` list → the kept process names (deduped) + the rejected entries with their reason. Pure.
/** @param {unknown[]} list @returns {{ names: string[], rejected: { name: string, reason: string }[] }} */
function checkNativeNames(list) {
    const names = [];
    const rejected = [];
    for (const v of list.slice(0, 64)) {
        const r = nativeProcessName(v);
        if (!('name' in r)) rejected.push({ name: String(v).slice(0, 64), reason: r.error });
        else if (!names.includes(r.name)) names.push(r.name);
    }
    return { names, rejected };
}

/**
 * @param {Object} deps
 * @param {Object} deps.tvMode
 * @param {Object} deps.cec
 * @param {Object} deps.displays
 * @param {Object} deps.flatpak `lib/flatpak/flatpak-cli.js` (`listRunningFlatpakApps`)
 * @param {(names: string[]) => Promise<string[]>} deps.runningProcessNames `lib/launch/running.js` — which native names run now
 * @param {Object} deps.prefs
 * @param {Object} deps.tvModeEnter
 * @param {(msg: string) => void} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {() => void} deps.quit the user quit (lib/bluetooth/quit-disconnect.js, then `app.quit()`) — the module does not know Electron
 */
function createTvModeHandlers(deps) {
    const {
        tvMode, cec, displays, flatpak, runningProcessNames, prefs, tvModeEnter, log, sendToRenderer, quit,
    } = deps;
    requireDeps(deps, [
        'tvMode', 'cec', 'displays', 'flatpak', 'runningProcessNames', 'prefs', 'tvModeEnter', 'log', 'sendToRenderer', 'quit',
    ], 'createTvModeHandlers');
    // One exit at a time: a second request (the held ○ again, a repeated message) gets the running one — two cleanups would switch
    // the monitors / the sound back twice, racing each other.
    /** @type {Promise<void> | null} */
    let exiting = null;
    function exitTvMode() {
        if (exiting) { log('TV mode exit already running — the repeated request is ignored'); return exiting; }
        exiting = (async () => {
            try {
                await tvMode.exitTvModeCleanup(log);
                // Optional TV standby (display.standbyOnExit) — AFTER the monitor/audio restore, best effort. The controllers: `quit()`.
                const cfg = displays.readDisplayConfig();
                if (cfg.standbyOnExit === true && await cec.cecAvailable()) {
                    await withTimeout(cec.standbyTv(cfg.cecTarget), CEC_STANDBY_TIMEOUT_MS, 'cec-standby');
                }
            } catch (err) {
                log(`TV mode exit error: ${err.message}`);
            } finally {
                quit();
            }
        })();
        return exiting;
    }

    // The TV control capabilities of this machine — the renderer hides the CEC-only rows based on it.
    async function getTvCapabilities() {
        return { cec: await cec.cecAvailable() };
    }

    // "TV mode: close" subview — the CURRENTLY running flatpak apps + the already selected `tvMode.closeFlatpak` entries (the non-running
    // ones too, so they can be removed); the native process names with the running ones among them; the (hand-written) pre-commands.
    async function listTvModeApps() {
        const tv = prefs.getTvMode();
        const closeNative = (tv.closeNative || []).filter((n) => typeof n === 'string');
        const [runningApps, nativeRunning] = await Promise.all([
            flatpak.listRunningFlatpakApps(),
            runningProcessNames(closeNative).catch(() => []),
        ]);
        return {
            running: runningApps, selected: tv.closeFlatpak || [], closeNative, nativeRunning,
            preCommands: (tv.preCommands || []).filter((c) => typeof c === 'string'),
        };
    }

    // A patch of the three lists. `closeFlatpak`: flatpak app IDs (→ a `flatpak kill` argument). `closeNative`: plain process names
    // (→ `pkill -x`; a pattern / protected name is rejected and reported). `preCommands`: the UI may only REMOVE — a new list keeps the
    // current commands it still names; a shell command is never ADDED from a renderer payload (user decision 2026-12-05: they are written
    // into config.json by hand, like every other payload gate: no shell from the renderer).
    function setTvMode(patch) {
        try {
            const changes = patch && typeof patch === 'object' ? patch : {};
            const cur = prefs.getTvMode();
            /** @type {Record<string, string[]>} */
            const next = {};
            let rejected = [];
            if (Array.isArray(changes.closeFlatpak)) next.closeFlatpak = arrayOf(changes.closeFlatpak, flatpakAppId);
            if (Array.isArray(changes.closeNative)) ({ names: next.closeNative, rejected } = checkNativeNames(changes.closeNative));
            if (Array.isArray(changes.preCommands)) next.preCommands = (cur.preCommands || []).filter((c) => changes.preCommands.includes(c));
            const saved = prefs.setTvMode(next);
            tvModeEnter.writeSidecar(saved); // ~/.local/share/launchers-launcher-tvmode for bin/tv-mode-enter.sh
            if (rejected.length) log(`TV mode: native entries rejected: ${rejected.map((r) => `${r.name} (${r.reason})`).join(', ')}`);
            sendToRenderer('tv-mode-changed', { ...saved, ok: true, rejected });
        } catch (err) {
            log(`TV mode save error: ${err.message}`);
            sendToRenderer('tv-mode-changed', { ...prefs.getTvMode(), ok: false, rejected: [] });
        }
    }

    return {
        exitTvMode, getTvCapabilities, listTvModeApps, setTvMode,
    };
}

/**
 * @param {Parameters<typeof createTvModeHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerTvModeIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerTvModeIpc');
    const h = createTvModeHandlers(deps);
    ipcMain.on('exit-tv-mode', () => h.exitTvMode());
    ipcMain.handle('get-tv-capabilities', () => h.getTvCapabilities());
    ipcMain.handle('list-tv-mode-apps', () => h.listTvModeApps());
    ipcMain.on('set-tv-mode', (event, patch) => h.setTvMode(patch));
    return h;
}

module.exports = { createTvModeHandlers, registerTvModeIpc, checkNativeNames };
