// @ts-check
'use strict';

// The main process's active launcher list: `raw()` = the stored `customLaunchers` (read by the maintenance handlers), `list()` = ordered +
// with accent overrides + `category` (the cards, the sidebar grids, launching); a reload hands the chosen native / flatpak variants to
// lib/xdg.js (the library modules read their data root from it). Background: docs/dev/architecture.md

/**
 * @param {object} deps
 * @param {{ readCustomLaunchers: () => any[], readLauncherOrder: () => any, orderLaunchers: (order: any, list: any[]) => any[],
 *   applyAccentOverrides: (list: any[], accents: any) => any[], applyCategories: (list: any[], catalog: any, categories: any, sections: any) => any[],
 *   readCustomSections: () => any, appVariantsFromLaunchers: (list: any[], catalog: any) => Record<string, string> }} deps.launchersLib
 * @param {any} deps.catalog data/launcher-catalog.json
 * @param {{ get: (key: string, fallback?: any) => any }} deps.config
 * @param {(map: Record<string, string>) => void} deps.setAppVariants lib/xdg.js
 */
function createLauncherState({ launchersLib, catalog, config, setAppVariants }) {
    /** @type {any[]} */
    let raw = [];
    /** @type {any[]} */
    let list = [];
    /** @type {string|null} */
    let variantsKey = null;

    /** Rereads from disk. @returns {boolean} the variant map changed (the first call does not count) */
    function load() {
        raw = launchersLib.readCustomLaunchers();
        const ordered = launchersLib.orderLaunchers(launchersLib.readLauncherOrder(), raw);
        const accented = launchersLib.applyAccentOverrides(ordered, config.get('launcherAccents', {}));
        list = launchersLib.applyCategories(accented, catalog, config.get('launcherCategories', {}), launchersLib.readCustomSections());
        const map = launchersLib.appVariantsFromLaunchers(raw, catalog);
        const key = JSON.stringify(Object.entries(map).sort());
        if (key === variantsKey) return false;
        const first = variantsKey === null;
        variantsKey = key;
        setAppVariants(map);
        return !first;
    }

    return {
        load,
        raw: () => raw,
        list: () => list,
        /** The reordered list (`set-launcher-order`, lib/ipc/launcher-manage-ipc.js) — until the next `load()`. @param {any[]} next */
        setList: (next) => { list = next; },
        /** The current variant map as a stable string (for the log). */
        variantsKey: () => variantsKey,
    };
}

module.exports = { createLauncherState };
