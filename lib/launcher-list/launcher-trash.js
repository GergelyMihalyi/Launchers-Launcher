// @ts-check
'use strict';

// Removing a launcher with an undo window: every launcher is removable (no fixed built-ins); the last removed one stays in a "trash"
// for `undoMs` — the entry, its place in the order and its custom ROM sources together — so the renderer's △ toast can bring it back.
// Deleting its imported icon WAITS until the trash is emptied (otherwise the restored card would have no icon). One item at a time: a
// newer removal finalizes the previous one. (If the launcher exits within the window, the imported icon may be orphaned in the icon
// folder — harmless.) The IPC around it: lib/ipc/launcher-manage-ipc.js. Background: docs/dev/renderer/home.md

const { LAUNCHER_REMOVE_UNDO_MS } = require('../timings.js');

/**
 * @param {Object} deps
 * @param {{ readCustomLaunchers: () => any[], writeCustomLaunchers: (list: any[]) => void, readLauncherOrder: () => string[],
 *   writeLauncherOrder: (order: string[]) => void }} deps.launchersLib lib/launcher-list/launcher-list.js
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} deps.config
 * @param {{ removeUserIcon: (icon: any) => any }} deps.appIcons lib/apps/app-icons.js
 * @param {(msg: string) => void} deps.log
 * @param {number} [deps.undoMs] the undo window (tests: short)
 */
function createLauncherTrash({ launchersLib, config, appIcons, log, undoMs = LAUNCHER_REMOVE_UNDO_MS }) {
    /** @type {{ entry: any, orderIndex: number, sources: any[], timer: any } | null} */
    let trash = null;

    /** Empties the trash: the imported icon is deleted now — unless a launcher re-added meanwhile (e.g. from the wizard) uses it. */
    function purge() {
        if (!trash) return;
        clearTimeout(trash.timer);
        const t = trash;
        trash = null;
        if (!launchersLib.readCustomLaunchers().some((l) => l.icon === t.entry.icon)) {
            appIcons.removeUserIcon(t.entry.icon);
        }
    }

    /**
     * Removes the launcher, its id from the order and its custom ROM sources (no orphan left); an existing one goes to the trash.
     * Throws on a write error. @param {string} id
     */
    function remove(id) {
        const all = launchersLib.readCustomLaunchers();
        const removed = all.find((l) => l.id === id);
        launchersLib.writeCustomLaunchers(all.filter((l) => l.id !== id));
        const fullOrder = launchersLib.readLauncherOrder();
        launchersLib.writeLauncherOrder(fullOrder.filter((oid) => oid !== id));
        const sources = config.get('customGameSources', []);
        const ownSources = Array.isArray(sources) ? sources.filter((s) => s && s.launcherId === id) : [];
        if (ownSources.length) config.set('customGameSources', sources.filter((s) => !s || s.launcherId !== id));
        if (!removed) return;
        purge();
        const timer = setTimeout(purge, undoMs);
        if (timer && typeof timer.unref === 'function') timer.unref();
        trash = { entry: removed, orderIndex: fullOrder.indexOf(id), sources: ownSources, timer };
        // Logged so a "my launcher is gone" report can be traced back to a removal (it once could not be).
        log(`launcher removed: ${id}`);
    }

    /**
     * Restores ONLY the trash content (never an arbitrary object — so it does not bypass the `checkLauncherPayload` gate: the entry
     * already passed it once): the entry, its place in the order, its custom ROM sources. Throws on a write error (the trash is then
     * already emptied). @param {string} id the launcher to restore (the renderer's toast knows it)
     * @returns {boolean} false = nothing to undo for this id (not the last removal, or the window is over)
     */
    function restore(id) {
        if (!trash || trash.entry.id !== id) {
            log(`undo-remove-launcher: no removal to undo (${id})`);
            return false;
        }
        const t = trash;
        clearTimeout(t.timer);
        trash = null;
        const all = launchersLib.readCustomLaunchers();
        if (!all.some((l) => l.id === id)) launchersLib.writeCustomLaunchers([...all, t.entry]);
        const order = launchersLib.readLauncherOrder().filter((oid) => oid !== id);
        if (t.orderIndex >= 0) {
            order.splice(Math.min(t.orderIndex, order.length), 0, id);
            launchersLib.writeLauncherOrder(order);
        }
        if (t.sources.length) {
            const sources = config.get('customGameSources', []);
            const rest = Array.isArray(sources) ? sources.filter((s) => !s || s.launcherId !== id) : [];
            config.set('customGameSources', [...rest, ...t.sources]);
        }
        log(`launcher restored: ${id}`);
        return true;
    }

    return { remove, restore, purge };
}

module.exports = { createLauncherTrash };
