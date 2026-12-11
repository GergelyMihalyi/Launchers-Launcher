// @ts-check
'use strict';

// The launcher LIST + its user-editable config keys (customLaunchers, launcherOrder, launcherAccents, launcherCategories,
// customSections). No `BrowserWindow` reference. This file is also the FACADE of the folder:
// it re-exports `launcher-variants.js` (native ↔ flatpak variant, manual path, install detection), `launcher-safety.js` (the
// add-launcher security gate) and the rescan of `appimage-scan.js` — main passes the whole thing to the IPC modules as `launchersLib`.
// The flatpak helpers (list/install/run/info) live in `lib/flatpak/`.

const config = require('../config/config.js');
const { flatpakRunAppId } = require('../flatpak/flatpak-parse.js');
const variants = require('./launcher-variants.js');
const safety = require('./launcher-safety.js');
const { rescanAppImages } = require('./appimage-scan.js');

const { nativeCmdsOf } = variants;
const { isValidLauncher, isAccentColor } = safety;

function readCustomLaunchers() {
    const parsed = config.get('customLaunchers', []);
    if (!Array.isArray(parsed)) return [];
    return parsed
        .filter(isValidLauncher)
        .map((l) => ({
            id: l.id, name: l.name, hint: l.hint || '', icon: l.icon || '',
            cmd: l.cmd, args: l.args, custom: true,
            ...(isAccentColor(l.accent) ? { accent: l.accent } : {}),
        }));
}

function writeCustomLaunchers(list) {
    config.set('customLaunchers', list);
}

function readLauncherOrder() {
    const parsed = config.get('launcherOrder', []);
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
}

function writeLauncherOrder(ids) {
    config.set('launcherOrder', ids);
}

// Orders the `raw` array by the id list; launchers missing from the list are appended in their original
// order; unknown ids are dropped. Always a fresh array (`raw` is not mutated).
function orderLaunchers(ids, raw) {
    const byId = new Map(raw.map((l) => [l.id, l]));
    const ordered = [];
    for (const id of ids) {
        if (byId.has(id)) {
            ordered.push(byId.get(id));
            byId.delete(id);
        }
    }
    for (const l of raw) {
        if (byId.has(l.id)) ordered.push(l);
    }
    return ordered;
}

// Per-launcher accent override (`launcherAccents` config key): the `{ id: '#rrggbb' }` map written by the
// `set-launcher-accent` IPC overrides the launcher's `accent` field. Invalid hex / non-string → that id is
// skipped (the launcher keeps its own value / the global --accent). Fresh array, no mutation.
function applyAccentOverrides(list, accents) {
    if (!accents || typeof accents !== 'object') return list.map((l) => ({ ...l }));
    return list.map((l) => {
        const ov = accents[l.id];
        return isAccentColor(ov) ? { ...l, accent: ov } : { ...l };
    });
}

// --- Categories (the sidebar layout's sections: renderer/sidebar/) ---
// Every launcher belongs to ONE category: a built-in one (`launcher` / `emulator` / `media`) or a user-made section
// (`customSections` config key, `section-<x>` ids). The default comes from the catalog entry's `category` (matched by id, or by
// the flatpak appid / native binary for a launcher added outside the catalog), else `launcher`; the `launcherCategories` map
// (`{ id: category }`) only stores the user's DIFFERENT choice — so an existing install needs no migration.
const BUILTIN_CATEGORIES = ['launcher', 'emulator', 'media'];
const SECTION_ID_RE = /^section-[a-z0-9]{1,24}$/;
// The icon ids a custom section / a game collection (lib/games/game-collections.js) may use (the SVGs are in the renderer,
// renderer/sidebar/sidebar-menu.js SB_SECTION_ICONS).
const SECTION_ICONS = ['star', 'heart', 'folder', 'music', 'film', 'tv', 'globe', 'book', 'cloud', 'puzzle', 'users', 'smile', 'trophy', 'zap'];
const SECTION_NAME_MAX = 40;
const SECTIONS_MAX = 12;

/** The user-made sections, validated: `[{ id, name, icon }]` (unknown icon → 'star'). */
function readCustomSections() {
    const parsed = config.get('customSections', []);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    return parsed.filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && SECTION_ID_RE.test(x.id)
        && typeof x.name === 'string' && x.name.trim() && !seen.has(x.id) && seen.add(x.id))
        .slice(0, SECTIONS_MAX)
        .map((x) => ({ id: x.id, name: x.name.trim().slice(0, SECTION_NAME_MAX), icon: SECTION_ICONS.includes(x.icon) ? x.icon : 'star' }));
}

function writeCustomSections(list) {
    config.set('customSections', list);
}

/** A valid category: a built-in one or the id of an existing section. */
function isCategory(v, sections) {
    return BUILTIN_CATEGORIES.includes(v) || (Array.isArray(sections) && sections.some((x) => x.id === v));
}

/** The catalog's category for a launcher (by id, flatpak appid or native binary), else `launcher`. */
function defaultCategoryOf(l, catalog) {
    const list = Array.isArray(catalog) ? catalog : [];
    const e = list.find((c) => c.id === l.id)
        || matchCatalogEntry(l, list)
        || (l.cmd !== 'flatpak' ? list.find((c) => nativeCmdsOf(c).includes(l.cmd)) : null);
    return e && BUILTIN_CATEGORIES.includes(e.category) ? e.category : 'launcher';
}

/** The `launcherCategories` map with the launcher's `category` set: the default is not stored (dropped), another choice is. Fresh object. */
function withLauncherCategory(map, l, category, catalog) {
    const out = { ...(map && typeof map === 'object' ? map : {}) };
    if (category === defaultCategoryOf(l, catalog)) delete out[l.id];
    else out[l.id] = category;
    return out;
}

/** Sets `category` on every launcher: the valid user choice (`map`) or the default. Fresh array, no mutation. */
function applyCategories(list, catalog, map, sections) {
    const m = map && typeof map === 'object' ? map : {};
    return list.map((l) => ({ ...l, category: isCategory(m[l.id], sections) ? m[l.id] : defaultCategoryOf(l, catalog) }));
}

/** A fresh section id not in `sections` (`section-<base36 time>`, +n on a clash). */
function newSectionId(sections, now = Date.now()) {
    const have = new Set((sections || []).map((x) => x.id));
    let n = now;
    let id = `section-${n.toString(36)}`;
    while (have.has(id)) id = `section-${(++n).toString(36)}`;
    return id;
}

// Matches the flatpak appid (the `args` item after `run`) against the catalog: if a manually added /
// browsed launcher's appid is in the catalog, returns that entry — the caller (`add-launcher`) takes its
// `name`/`hint`/`icon`/`accent` instead of the generic flatpak metadata. Non-flatpak / no match → null.
function matchCatalogEntry(entry, catalog) {
    if (!entry || entry.cmd !== 'flatpak' || !Array.isArray(catalog)) return null;
    const appId = flatpakRunAppId(entry.args);
    if (!appId) return null;
    return catalog.find((c) => flatpakRunAppId(c.args) === appId) || null;
}

module.exports = {
    ...variants,
    ...safety,
    rescanAppImages,
    readCustomLaunchers, writeCustomLaunchers, readLauncherOrder, writeLauncherOrder, orderLaunchers,
    applyAccentOverrides, matchCatalogEntry,
    BUILTIN_CATEGORIES, SECTION_ICONS, SECTION_NAME_MAX, SECTIONS_MAX,
    readCustomSections, writeCustomSections, isCategory, defaultCategoryOf, withLauncherCategory, applyCategories, newSectionId,
};
