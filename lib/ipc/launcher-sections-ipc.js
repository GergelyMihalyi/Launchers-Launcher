// @ts-check
'use strict';

// Bodies of the IPC handlers of the home screen's menu sections: a launcher's category (a built-in one or a user-made section —
// `launcherCategories`) and the user-made sections themselves (`customSections`: create / rename / delete). Channels:
// `set-launcher-category`, `get-custom-sections`, `save-custom-section`, `remove-custom-section`. The launcher-list state is main's
// (lib/launcher-list/launcher-state.js, as in launcher-manage-ipc): a `getLaunchersRaw()` getter + `reloadLaunchers()` callback come
// in. Registered by `registerLauncherListIpc` (lib/ipc/ipc-groups.js). Background: docs/dev/renderer/sidebar.md

const { requireDeps } = require('./require-deps.js');

/**
 * @param {object} deps
 * @param {typeof import('../launcher-list/launcher-list.js')} deps.launchersLib
 * @param {any[]} deps.launcherCatalog `data/launcher-catalog.json`
 * @param {typeof import('../config/config.js')} deps.config
 * @param {(msg: string) => void} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {() => import('../types.js').Launcher[]} deps.getLaunchersRaw
 * @param {() => void} deps.reloadLaunchers
 * @param {() => any} deps.launchersPayload
 */
function createLauncherSectionsHandlers(deps) {
    const { launchersLib, launcherCatalog, config, log, sendToRenderer, getLaunchersRaw, reloadLaunchers, launchersPayload } = deps;
    requireDeps(deps, ['launchersLib', 'launcherCatalog', 'config', 'log', 'sendToRenderer', 'getLaunchersRaw', 'reloadLaunchers', 'launchersPayload'], 'createLauncherSectionsHandlers');

    // `{ id, category }` — a built-in category or an existing section id; the catalog default is not stored (the map only keeps a
    // different choice, `withLauncherCategory`), an invalid one is rejected.
    function setLauncherCategory(payload) {
        const { id, category } = payload || {};
        const launcher = getLaunchersRaw().find((l) => l.id === id);
        if (!launcher || !launchersLib.isCategory(category, launchersLib.readCustomSections())) {
            log(`set-launcher-category: rejected: ${JSON.stringify(payload)}`);
            return;
        }
        try {
            config.set('launcherCategories',
                launchersLib.withLauncherCategory(config.get('launcherCategories', {}), launcher, category, launcherCatalog));
            reloadLaunchers();
        } catch (err) {
            log(`set-launcher-category save error: ${err.message}`);
        }
        sendToRenderer('launchers-changed', launchersPayload());
    }

    // Create (no `id`) or update (`id` of an existing one): `{ id?, name, icon }`. Returns `{ ok, sections, id }`; a push
    // `custom-sections-changed` goes out too (another page / the menu redraws from it).
    function saveCustomSection(payload) {
        const req = payload && typeof payload === 'object' ? payload : {};
        const name = typeof req.name === 'string' ? req.name.trim().slice(0, launchersLib.SECTION_NAME_MAX) : '';
        const icon = launchersLib.SECTION_ICONS.includes(req.icon) ? req.icon : 'star';
        const sections = launchersLib.readCustomSections();
        if (!name) return { ok: false, sections };
        let id = typeof req.id === 'string' ? req.id : null;
        let next;
        if (id) {
            if (!sections.some((x) => x.id === id)) return { ok: false, sections };
            next = sections.map((x) => (x.id === id ? { id, name, icon } : x));
        } else {
            if (sections.length >= launchersLib.SECTIONS_MAX) return { ok: false, sections };
            id = launchersLib.newSectionId(sections);
            next = [...sections, { id, name, icon }];
        }
        try {
            launchersLib.writeCustomSections(next);
        } catch (err) {
            log(`save-custom-section error: ${err.message}`);
            return { ok: false, sections };
        }
        sendToRenderer('custom-sections-changed', next);
        return { ok: true, sections: next, id };
    }

    // Deleting a section: its launchers go back to their default category (their `launcherCategories` entries are dropped).
    function removeCustomSection(id) {
        const sections = launchersLib.readCustomSections();
        if (!sections.some((x) => x.id === id)) return { ok: false, sections };
        const next = sections.filter((x) => x.id !== id);
        try {
            launchersLib.writeCustomSections(next);
            const map = { ...(config.get('launcherCategories', {}) || {}) };
            for (const [lid, cat] of Object.entries(map)) if (cat === id) delete map[lid];
            config.set('launcherCategories', map);
            reloadLaunchers();
        } catch (err) {
            log(`remove-custom-section error: ${err.message}`);
            return { ok: false, sections };
        }
        sendToRenderer('custom-sections-changed', next);
        sendToRenderer('launchers-changed', launchersPayload());
        return { ok: true, sections: next };
    }

    return { setLauncherCategory, saveCustomSection, removeCustomSection };
}

/**
 * @param {Parameters<typeof createLauncherSectionsHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerLauncherSectionsIpc(deps) {
    const { ipcMain, launchersLib } = deps;
    requireDeps(deps, ['ipcMain'], 'registerLauncherSectionsIpc');
    const h = createLauncherSectionsHandlers(deps);
    ipcMain.on('set-launcher-category', (event, payload) => h.setLauncherCategory(payload));
    ipcMain.handle('get-custom-sections', () => launchersLib.readCustomSections());
    ipcMain.handle('save-custom-section', (event, payload) => h.saveCustomSection(payload));
    ipcMain.handle('remove-custom-section', (event, id) => h.removeCustomSection(id));
    return h;
}

module.exports = { createLauncherSectionsHandlers, registerLauncherSectionsIpc };
