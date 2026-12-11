// @ts-check
'use strict';

// Bodies of the launcher-list maintenance IPC handlers: list query (`get-launchers`), order + accent color, the catalog, the
// installed-app list of the "+ Add launcher" wizard, the icon list, add (catalog id OR a full object) / remove (with undo,
// lib/launcher-list/launcher-trash.js). The in-app flatpak install lives in `flatpak-install-ipc.js` (it adds through `addLauncher`), the
// native ↔ flatpak variant + the manual path in `launcher-variant-ipc.js`, the category + the user-made menu sections in
// `launcher-sections-ipc.js`. The module does not know Electron; the caller passes `repoRoot`. The launcher-list state is
// main's (lib/launcher-list/launcher-state.js): a `getLaunchersRaw()` getter + `setLaunchers(list)` setter + `reloadLaunchers()`
// callback come in. Background: docs/dev/launching.md#launch-handlers-and-argument-builders

const fs = require('fs');
const path = require('path');
const defaultDesktopEntries = require('../apps/desktop-entries.js');
const defaultAppIcons = require('../apps/app-icons.js');
const { buildInstalledAppItems } = require('../apps/installed-apps.js');
const { requireDeps } = require('./require-deps.js');
const { createLauncherTrash } = require('../launcher-list/launcher-trash.js');

/**
 * @param {object} deps
 * @param {typeof import('../launcher-list/launcher-list.js')} deps.launchersLib
 * @param {typeof import('../flatpak/flatpak-cli.js')} deps.flatpak `lib/flatpak/flatpak-cli.js` (the installed flatpak apps)
 * @param {any[]} deps.launcherCatalog `data/launcher-catalog.json`
 * @param {typeof import('../config/config.js')} deps.config
 * @param {((msg: string) => void) & { warn: (msg: string) => void }} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {string} deps.repoRoot
 * @param {() => import('../types.js').Launcher[]} deps.getLaunchersRaw
 * @param {(list: import('../types.js').Launcher[]) => void} deps.setLaunchers
 * @param {() => void} deps.reloadLaunchers
 * @param {() => any} deps.launchersPayload
 * @param {{ listDesktopApps: () => Promise<any[]> }} [deps.desktopEntries] `lib/apps/desktop-entries.js` (tests: fake)
 * @param {typeof defaultAppIcons} [deps.appIcons] `lib/apps/app-icons.js` (tests: fake roots)
 * @param {number} [deps.undoMs] the undo window of a removal (lib/launcher-list/launcher-trash.js; tests: short)
 */
function createLauncherManageHandlers(deps) {
    const {
        launchersLib, flatpak, launcherCatalog, config, log, sendToRenderer, repoRoot,
        getLaunchersRaw, setLaunchers, reloadLaunchers, launchersPayload,
        desktopEntries = defaultDesktopEntries, appIcons = defaultAppIcons, undoMs,
    } = deps;
    requireDeps(deps, ['launchersLib', 'flatpak', 'launcherCatalog', 'config', 'log', 'sendToRenderer', 'repoRoot',
        'getLaunchersRaw', 'setLaunchers', 'reloadLaunchers', 'launchersPayload'], 'createLauncherManageHandlers');
    const launcherTrash = createLauncherTrash({ launchersLib, config, appIcons, log, undoMs });

    function setLauncherOrder(ids) {
        try {
            const launchersRaw = getLaunchersRaw();
            const known = new Set(launchersRaw.map((l) => l.id));
            const seen = new Set();
            const valid = (Array.isArray(ids) ? ids : []).filter((id) => {
                if (!known.has(id) || seen.has(id)) return false;
                seen.add(id);
                return true;
            });
            launchersLib.writeLauncherOrder(valid);
            setLaunchers(launchersLib.orderLaunchers(valid, launchersRaw));
        } catch (err) {
            log(`Launcher order save error: ${err.message}`);
        }
        sendToRenderer('launchers-changed', launchersPayload());
    }

    // Per-launcher accent override. `{ id, accent }` — `accent` is `#rrggbb` OR null/'' (clear → back to the default).
    function setLauncherAccent(payload) {
        const { id, accent } = payload || {};
        if (!id || !getLaunchersRaw().some((l) => l.id === id)) {
            log(`set-launcher-accent: unknown launcher id: ${id}`);
            return;
        }
        try {
            const map = { ...(config.get('launcherAccents', {}) || {}) };
            if (launchersLib.isAccentColor(accent)) map[id] = accent;
            else delete map[id];
            config.set('launcherAccents', map);
            reloadLaunchers();
        } catch (err) {
            log(`set-launcher-accent save error: ${err.message}`);
        }
        sendToRenderer('launchers-changed', launchersPayload());
    }

    // The "Installed application" list of the "+ Add launcher" wizard: installed flatpak apps (`flatpak list`) + native
    // `.desktop` entries (lib/apps/desktop-entries.js) — discovery here, merging in the pure `buildInstalledAppItems` of
    // lib/apps/installed-apps.js. `{ ok, items }` (the query-wrapper pattern).
    async function listInstalledApps() {
        try {
            const [flatpaks, natives, index] = await Promise.all([
                flatpak.listInstalledFlatpakApps().catch(() => []),
                desktopEntries.listDesktopApps().catch(() => []),
                appIcons.buildIconIndex().catch(() => new Map()),
            ]);
            const items = buildInstalledAppItems({
                flatpaks, natives, catalog: launcherCatalog, launchers: getLaunchersRaw(),
                resolveIcon: (name) => appIcons.resolveIconFile(name, index),
            });
            return { ok: true, items };
        } catch (err) {
            log(`list-installed-apps error: ${err.message}`);
            return { ok: false, items: [] };
        }
    }

    // The catalog + per entry its install state (`catalogInstallFields`) and whether it is added. The AppImage folders are
    // rescanned first (a file placed there since is found).
    async function listLauncherCatalog() {
        const activeIds = new Set(getLaunchersRaw().map((l) => l.id));
        const manualPaths = launchersLib.readLauncherPaths();
        launchersLib.rescanAppImages();
        const dets = await launchersLib.detectLauncherInstalls(launcherCatalog);
        return launcherCatalog.map((e, i) => ({
            ...e,
            ...launchersLib.catalogInstallFields(e, dets[i], manualPaths[e.id]),
            active: activeIds.has(e.id),
        }));
    }

    // Files of the assets/icons/ folder for the icon picker. Relative path (like the `icon` field of
    // data/launcher-catalog.json). Best effort — empty list on error.
    function listIcons() {
        try {
            return fs.readdirSync(path.join(repoRoot, 'assets', 'icons'))
                .filter((f) => /\.(png|svg)$/i.test(f))
                .sort()
                .map((f) => `assets/icons/${f}`);
        } catch (err) {
            log(`list-icons error: ${err.message}`);
            return [];
        }
    }

    // Appends a launcher entry (catalog `id` OR a full object) to `customLaunchers` + `reloadLaunchers()` +
    // `launchers-changed`. Called by the `add-launcher` IPC AND the success branch of `installFlatpak` (flatpak-install-ipc.js). Catalog id → sync
    // save. Object payload → `checkLauncherPayload` (security: the renderer must not add an arbitrary command); the "Custom command" (`custom`)
    // branch only saves if the command exists (async → a Promise then; a picked, downloaded AppImage gets `u+x` first). Rejection → `app-error`.
    function addLauncher(payload) {
        if (typeof payload === 'string') {
            const entry = launcherCatalog.find((e) => e.id === payload) || null;
            if (!entry) {
                log(`add-launcher: unknown catalog id: ${JSON.stringify(payload)}`);
                return undefined;
            }
            saveLauncherEntry(entry);
            return undefined;
        }
        const check = launchersLib.checkLauncherPayload(payload, launcherCatalog);
        if (!check.ok) {
            rejectAddLauncher(payload, check.reason, 'err.launcherRejected');
            return undefined;
        }
        // The wizard sends the installed app's icon file (`iconFile`) — it is copied into the launcher's own icon
        // folder (lib/apps/app-icons.js), the entry gets the `file://` URL.
        if (payload.iconFile && !check.entry.icon) {
            const imported = appIcons.importLauncherIcon(payload.iconFile, check.entry.id);
            if (imported.ok) check.entry.icon = imported.url;
            else log(`add-launcher: icon import skipped (${imported.reason}): ${payload.iconFile}`);
        }
        if (check.kind === 'flatpak') {
            // Manually added / browsed flatpak launcher — if the appid is in the catalog, take its nicer metadata AND the
            // catalog id (instead of the wizard's `flatpak-<appid>` id — so the catalog row counts as "added", the
            // native ↔ flatpak switch works, and no second card is created for the same app).
            const match = launchersLib.matchCatalogEntry(check.entry, launcherCatalog);
            // The catalog's built-in icon takes precedence over the imported one (which is deleted then).
            const icon = (match && match.icon) || check.entry.icon;
            saveLauncherEntry(match ? { ...match, id: match.id, args: check.entry.args, icon } : check.entry, payload.category);
            if (icon !== check.entry.icon) appIcons.removeUserIcon(check.entry.icon);
            return undefined;
        }
        if (check.kind === 'native') {
            // Native binary of a catalog program (e.g. from the wizard's "Installed application" list, with a
            // `custom-<name>` id) → the catalog entry's id + metadata, like the flatpak branch.
            const cat = launcherCatalog.find((c) => launchersLib.nativeCmdsOf(c).includes(check.entry.cmd));
            if (cat && cat.id !== check.entry.id) {
                const icon = cat.icon || check.entry.icon;
                saveLauncherEntry({ ...cat, id: cat.id, cmd: check.entry.cmd, args: check.entry.args, icon }, payload.category);
                if (icon !== check.entry.icon) appIcons.removeUserIcon(check.entry.icon);
                return undefined;
            }
            saveLauncherEntry(check.entry, payload.category);
            return undefined;
        }
        launchersLib.makeAppImageExecutable(check.entry.cmd, log);
        return launchersLib.commandExists(check.entry.cmd).then((exists) => {
            if (!exists) {
                appIcons.removeUserIcon(check.entry.icon);
                rejectAddLauncher(payload, `the command was not found: ${check.entry.cmd}`, 'err.launcherNotFound');
                return;
            }
            log.warn(`add-launcher: custom command added: ${check.entry.cmd} ${check.entry.args.join(' ')}`);
            saveLauncherEntry(check.entry, payload.category);
        });
    }

    function rejectAddLauncher(payload, reason, errorKey) {
        log.warn(`add-launcher rejected (${reason}): ${JSON.stringify(payload)}`);
        sendToRenderer('app-error', {
            appId: 'add-launcher', error: `Cannot add the launcher: ${reason}`, errorKey,
            params: { cmd: String((payload && payload.cmd) || '') },
        });
    }

    // `category` (optional, from the wizard's preview step — the sidebar "＋" tile presets it): stored only when valid AND it
    // differs from the default (`withLauncherCategory`, as `set-launcher-category` in launcher-sections-ipc.js).
    function saveLauncherEntry(entry, category) {
        try {
            const custom = launchersLib.readCustomLaunchers();
            if (!custom.some((l) => l.id === entry.id)) {
                custom.push({
                    id: entry.id, name: entry.name, hint: entry.hint || '', icon: entry.icon || '',
                    cmd: entry.cmd, args: entry.args, custom: true,
                    ...(launchersLib.isAccentColor(entry.accent) ? { accent: entry.accent } : {}),
                });
                launchersLib.writeCustomLaunchers(custom);
            }
            if (category !== undefined && launchersLib.isCategory(category, launchersLib.readCustomSections())) {
                config.set('launcherCategories',
                    launchersLib.withLauncherCategory(config.get('launcherCategories', {}), entry, category, launcherCatalog));
            }
            reloadLaunchers();
        } catch (err) {
            log(`add-launcher save error: ${err.message}`);
        }
        sendToRenderer('launchers-changed', launchersPayload());
    }

    // Every launcher is removable; the last removed one can be brought back within `undoMs` (lib/launcher-list/launcher-trash.js).
    function removeLauncher(id) {
        try {
            launcherTrash.remove(id);
            reloadLaunchers();
        } catch (err) {
            log(`remove-launcher error: ${err.message}`);
        }
        sendToRenderer('launchers-changed', launchersPayload());
    }

    /** `true` = restored (also when a write failed midway — the trash is emptied either way). */
    function undoRemoveLauncher(id) {
        try {
            if (!launcherTrash.restore(id)) return false;
            reloadLaunchers();
        } catch (err) {
            log(`undo-remove-launcher error: ${err.message}`);
        }
        sendToRenderer('launchers-changed', launchersPayload());
        return true;
    }

    return {
        setLauncherOrder, setLauncherAccent, listInstalledApps, listLauncherCatalog, listIcons, addLauncher, removeLauncher, undoRemoveLauncher,
        saveLauncherEntry,
    };
}

/**
 * @param {Parameters<typeof createLauncherManageHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike,
 *   safeList: (label: string, fn: () => any) => Promise<{ ok: boolean, items: any[] }> }} deps
 */
function registerLauncherManageIpc(deps) {
    const { ipcMain, launchersPayload, safeList } = deps;
    requireDeps(deps, ['ipcMain', 'launchersPayload', 'safeList'], 'registerLauncherManageIpc');
    const h = createLauncherManageHandlers(deps);
    ipcMain.handle('get-launchers', () => launchersPayload());
    ipcMain.on('set-launcher-order', (event, ids) => h.setLauncherOrder(ids));
    ipcMain.on('set-launcher-accent', (event, payload) => h.setLauncherAccent(payload));
    ipcMain.handle('list-installed-apps', () => h.listInstalledApps());
    ipcMain.handle('list-launcher-catalog', () => safeList('Launcher catalog error', () => h.listLauncherCatalog()));
    ipcMain.handle('list-icons', () => h.listIcons());
    ipcMain.on('add-launcher', (event, payload) => h.addLauncher(payload));
    ipcMain.on('remove-launcher', (event, id) => h.removeLauncher(id));
    ipcMain.on('undo-remove-launcher', (event, id) => h.undoRemoveLauncher(id));
    return h;
}

module.exports = { createLauncherManageHandlers, registerLauncherManageIpc };
