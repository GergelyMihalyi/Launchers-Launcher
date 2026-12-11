// @ts-check
'use strict';

const { requireDeps } = require('./require-deps.js');

// IPC of the preference keys: ONE generic channel triple for every key of `prefs.PREFS` (lib/prefs.js) — `get-pref` (invoke, key →
// value), `set-pref` (send, `{ key, value }`), `pref-changed` (push, `{ key, ok, value }` — the stored value; on a failed write the old one,
// so the renderer's optimistic UI reverts) — + the synchronous boot state. A NEW SIMPLE PREFERENCE = 1 row in `prefs.PREFS` (+ a side
// effect here, if it has one); no new channel. Background: docs/dev/infrastructure.md#preferences

/**
 * @param {Object} deps
 * @param {{ on: (channel: string, fn: (event: any, payload?: any) => void) => any, handle: (channel: string, fn: (event: any, payload?: any) => any) => void }} deps.ipcMain
 * @param {typeof import('../prefs.js')} deps.prefs
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {((msg: string) => void) & { warn: (msg: string) => void, error: (msg: string) => void }} deps.log
 * @param {{ writeSidecar: (mac: any) => void }} deps.mainController
 * @param {{ writeSidecar: (enabled: boolean) => void }} deps.autostart
 * @param {{ writeAutostartEntry: (repoRoot: string) => void, removeAutostartEntry: () => void }} deps.xdgAutostart
 * @param {string} deps.repoRoot for the `Exec=` of the XDG autostart entry (main.js `__dirname`)
 * @param {() => void} deps.stopDoNotDisturb
 * @param {string|null} deps.safeModeReason reason of the safe mode (`null` = normal start)
 * @param {{ backupDate: string|null } | null} deps.configRecovery a corrupt config.json met at this start (lib/config/config-boot.js:
 *   `backupDate` = the daily backup restored, `null` = none was intact); `null` = no corruption
 * @param {() => void} [deps.onSteamEnvChanged] the Steam games' env files are rebuilt (lib/ipc/steam-env-ipc.js `resync`)
 */
function registerPrefsIpc(deps) {
    const {
        ipcMain, prefs, sendToRenderer, log, mainController, autostart, xdgAutostart, repoRoot, stopDoNotDisturb, safeModeReason,
        configRecovery, onSteamEnvChanged = () => {},
    } = deps;
    requireDeps(deps, ['ipcMain', 'prefs', 'sendToRenderer', 'log', 'mainController', 'autostart', 'xdgAutostart', 'repoRoot',
        'stopDoNotDisturb', 'safeModeReason', 'configRecovery'], 'registerPrefsIpc');

    // What a successful write also does outside the config (runs AFTER `set()`, with the stored value).
    /** @type {Record<string, (next: any) => void>} */
    const PREF_SIDE_EFFECTS = {
        // the sidecars of the shell scripts (lib/sidecars/)
        mainController: (next) => mainController.writeSidecar(next && next.mac),
        controllerAutostart: (next) => autostart.writeSidecar(next),
        startWithSystem: (next) => {
            if (next) xdgAutostart.writeAutostartEntry(repoRoot);
            else xdgAutostart.removeAutostartEntry();
        },
        // Turning it off also stops a live inhibit (Settings is unreachable while playing anyway, but the machine must not stay muted
        // after a stuck launch sequence either).
        doNotDisturb: (next) => { if (!next) stopDoNotDisturb(); },
        // the global Proton defaults reach the Steam games through their env files (lib/ipc/steam-env-ipc.js)
        protonDefaults: () => onSteamEnvChanged(),
    };

    /** @param {unknown} key */
    const prefOf = (key) => (typeof key === 'string' && Object.hasOwn(prefs.PREFS, key) ? prefs.PREFS[key] : null);

    // Synchronous boot state, BEFORE the first paint: the safe-mode reason (the banner of renderer/i18n/i18n-static-labels.js) + a corrupt
    // config.json rescued at this start (the toast of renderer/home/config-recovery-toast.js). The rescue is told ONCE: the first read
    // consumes it, a renderer reload in the same run does not repeat it. The handler is registered at module load, well before the
    // window / preload exist.
    let pendingConfigRecovery = configRecovery;
    ipcMain.on('get-boot-state', (event) => {
        event.returnValue = { safeMode: safeModeReason, configRecovery: pendingConfigRecovery };
        pendingConfigRecovery = null;
    });

    ipcMain.handle('get-pref', (event, key) => {
        const pref = prefOf(key);
        if (!pref) throw new Error(`unknown preference: ${String(key).slice(0, 60)}`);
        return pref.get();
    });

    ipcMain.on('set-pref', (event, payload) => {
        const key = payload && payload.key;
        const pref = prefOf(key);
        if (!pref) {
            log.warn(`set-pref: unknown preference: ${String(key).slice(0, 60)}`);
            return;
        }
        // A failed side effect (e.g. the autostart entry not written) takes the stored value back too: the reply's "failed" and value
        // must match what the config holds.
        const prev = pref.get();
        try {
            const next = pref.set(payload.value);
            try {
                if (PREF_SIDE_EFFECTS[key]) PREF_SIDE_EFFECTS[key](next);
            } catch (err) {
                pref.set(prev);
                throw err;
            }
            sendToRenderer('pref-changed', { key, ok: true, value: next });
        } catch (err) {
            log.error(`Preference "${key}" save error: ${err.message}`);
            sendToRenderer('pref-changed', { key, ok: false, value: pref.get() });
        }
    });
}

module.exports = { registerPrefsIpc };
