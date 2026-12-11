// @ts-check
'use strict';

// The in-app Flathub install IPC (`install-flatpak` / `install-flatpaks`): a catalog entry's "Install" (success → the launcher is added
// through launcher-manage-ipc's `addLauncher`) and the setup wizard's batch, each launcher with its own top-bar download chip. The
// install itself, one app at a time, is lib/launcher-list/flatpak-installer.js. Background: docs/dev/launchers/README.md#in-app-install

const { requireDeps } = require('./require-deps.js');
const { createFlatpakInstaller } = require('../launcher-list/flatpak-installer.js');

const NO_DOWNLOADS = { begin: () => ({ progress() {}, end() {} }) };

/**
 * @param {Object} deps
 * @param {typeof import('../flatpak/flatpak-cli.js')} deps.flatpak `lib/flatpak/flatpak-cli.js` (the streaming run of the install)
 * @param {any[]} deps.launcherCatalog `data/launcher-catalog.json`
 * @param {(msg: string) => void} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {() => import('../types.js').Launcher[]} deps.getLaunchersRaw
 * @param {(payload: any) => unknown} deps.addLauncher   adds a catalog id (lib/ipc/launcher-manage-ipc.js)
 * @param {{ begin: (launcherId: string, kind: 'install', opts?: { pct?: number }) => { progress: (pct: number) => void,
 *   end: (ok?: boolean) => void } }} [deps.downloads] the top bar's download chips (lib/ipc/downloads-ipc.js)
 * @param {(id: string) => Promise<unknown>} [deps.afterFlatpakInstall] an ALREADY added launcher's flatpak installed again (lib/ipc/ipc-groups.js:
 *   the variant repair + the "Not installed" recheck)
 */
function createFlatpakInstallHandlers(deps) {
    const {
        flatpak, launcherCatalog, log, sendToRenderer, getLaunchersRaw, addLauncher,
        downloads = NO_DOWNLOADS, afterFlatpakInstall = async () => {},
    } = deps;
    requireDeps(deps, ['flatpak', 'launcherCatalog', 'log', 'sendToRenderer', 'getLaunchersRaw', 'addLauncher'], 'createFlatpakInstallHandlers');

    // In-app flatpak install (lib/launcher-list/flatpak-installer.js, one at a time, app by app): a catalog entry's "Install" (`{ id }`,
    // success → auto add) and the wizard's batch (`{ ids }`, `finish-setup` adds them; its pushes carry `ids`, no `id`). Pushes:
    // `flatpak-install-progress` / `-done`; a failure carries the reason as an i18n key (`errorKey` + `params`, `error` = the log text), the
    // batch's done also `installed` / `failed` (catalog ids — some may be installed even when others failed).
    const installer = createFlatpakInstaller({ flatpak, log });

    /** @param {{ errorKey?: string, params?: Record<string, string>, error?: string }} f */
    const reasonOf = (f) => ({ errorKey: f.errorKey, ...(f.params ? { params: f.params } : {}), error: f.error });

    // One download chip per launcher being installed (queued ones at 0 %); `endRest` closes what the installer did not report (it was
    // busy / failed before the app) as failed.
    function installJobs(/** @type {any[]} */ entries) {
        const jobs = new Map(entries.map((e) => [e.flathubId, downloads.begin(e.id, 'install', { pct: 0 })]));
        return {
            onApp: (/** @type {string} */ appId, /** @type {{ pct?: number, ok?: boolean }} */ u) => {
                const job = jobs.get(appId);
                if (!job) return;
                if (typeof u.pct === 'number') job.progress(u.pct);
                else job.end(u.ok !== false);
            },
            endRest: () => { for (const job of jobs.values()) job.end(false); },
        };
    }

    async function installFlatpak(payload) {
        const { id } = payload || {};
        const entry = launcherCatalog.find((e) => e.id === id);
        if (!entry || !entry.flathubId) {
            sendToRenderer('flatpak-install-done', { ok: false, id, error: 'unknown catalog entry' });
            return;
        }
        const jobs = installJobs([entry]);
        const res = await installer.install([entry.flathubId], (pct) => sendToRenderer('flatpak-install-progress', { id, pct }), jobs.onApp);
        jobs.endRest();
        // Already added (its launcher menu's "Install from Flathub" — the program was removed): no second entry, the caller rechecks it.
        if (res.ok && getLaunchersRaw().some((l) => l.id === id)) {
            afterFlatpakInstall(id).catch((err) => log(`install-flatpak: recheck error: ${err.message}`));
        } else if (res.ok) {
            addLauncher(id);
        }
        sendToRenderer('flatpak-install-done', { ok: res.ok, id, ...(res.ok ? {} : reasonOf(res)) });
    }

    async function installFlatpaks(payload) {
        const wanted = Array.isArray(payload && payload.ids) ? payload.ids : [];
        const entries = launcherCatalog.filter((e) => e.flathubId && wanted.includes(e.id));
        const ids = entries.map((e) => e.id);
        if (!ids.length) {
            sendToRenderer('flatpak-install-done', { ok: false, ids, error: 'unknown catalog entry' });
            return;
        }
        const progress = (pct) => sendToRenderer('flatpak-install-progress', { ids, pct });
        const jobs = installJobs(entries);
        const res = await installer.install(entries.map((e) => e.flathubId), progress, jobs.onApp);
        jobs.endRest();
        /** @param {string} appId */
        const idOf = (appId) => (entries.find((e) => e.flathubId === appId) || { id: appId }).id;
        sendToRenderer('flatpak-install-done', {
            ok: res.ok,
            ids,
            installed: res.installed.map(idOf),
            failed: res.failed.map((f) => ({ id: idOf(f.appId), ...reasonOf(f) })),
            ...(res.ok ? {} : reasonOf(res)),
        });
    }

    return { installFlatpak, installFlatpaks };
}

/**
 * @param {Parameters<typeof createFlatpakInstallHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerFlatpakInstallIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerFlatpakInstallIpc');
    const h = createFlatpakInstallHandlers(deps);
    ipcMain.on('install-flatpak', (event, payload) => h.installFlatpak(payload));
    ipcMain.on('install-flatpaks', (event, payload) => h.installFlatpaks(payload));
    return h;
}

module.exports = { createFlatpakInstallHandlers, registerFlatpakInstallIpc };
