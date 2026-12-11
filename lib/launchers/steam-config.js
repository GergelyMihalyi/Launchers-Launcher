// @ts-check
'use strict';

// Steam's own client config, READ-ONLY: the per-game launch options (`userdata/<id>/config/localconfig.vdf` → `…/apps/<appid>/LaunchOptions`,
// the most recently written user's) and the compatibility tool of a game (`config/config.vdf` → `CompatToolMapping`, `"0"` = Steam's
// default for every game). Steam rewrites both files itself (localconfig at a game launch and at exit — a launch option typed into Steam
// shows here only after that), so they are never written from here. Background: docs/dev/proton.md#steam-games

const fs = require('fs');
const path = require('path');
const { parseVdf, vdfGet } = require('./shared/vdf-text.js');
const { parseLibraryFolders } = require('./steam-library.js');

/** The local user folders (`userdata/<numeric id>/`, not `0`). @param {string} steamRoot */
function steamUserDirs(steamRoot) {
    try {
        return fs.readdirSync(path.join(steamRoot, 'userdata'), { withFileTypes: true })
            .filter((e) => e.isDirectory() && /^\d+$/.test(e.name) && e.name !== '0')
            .map((e) => path.join(steamRoot, 'userdata', e.name));
    } catch {
        return [];
    }
}

/** `{ <appid>: <launch option text> }` from a `localconfig.vdf` (only the non-empty ones). Pure. @param {string} text */
function parseLaunchOptions(text) {
    const apps = vdfGet(parseVdf(text), 'UserLocalConfigStore', 'Software', 'Valve', 'Steam', 'apps');
    /** @type {Record<string, string>} */
    const out = {};
    if (!apps || typeof apps !== 'object') return out;
    for (const [appid, node] of Object.entries(apps)) {
        const opt = vdfGet(node, 'LaunchOptions');
        if (/^\d+$/.test(appid) && typeof opt === 'string' && opt.trim()) out[appid] = opt;
    }
    return out;
}

/** `{ <appid or "0">: <tool name> }` from `config.vdf` (only the non-empty names). Pure. @param {string} text */
function parseCompatToolMapping(text) {
    const map = vdfGet(parseVdf(text), 'InstallConfigStore', 'Software', 'Valve', 'Steam', 'CompatToolMapping');
    /** @type {Record<string, string>} */
    const out = {};
    if (!map || typeof map !== 'object') return out;
    for (const [appid, node] of Object.entries(map)) {
        const name = vdfGet(node, 'name');
        if (/^\d+$/.test(appid) && typeof name === 'string' && name) out[appid] = name;
    }
    return out;
}

/** @param {string} file @returns {{ mtimeMs: number }|null} */
function statOrNull(file) {
    try { return fs.statSync(file); } catch { return null; }
}

/** The newest user's `localconfig.vdf` (several accounts on one machine: the last one used wins), or `null`. @param {string} steamRoot */
function newestLocalConfig(steamRoot) {
    let best = null;
    for (const dir of steamUserDirs(steamRoot)) {
        const file = path.join(dir, 'config', 'localconfig.vdf');
        const st = statOrNull(file);
        if (st && (!best || st.mtimeMs > best.mtimeMs)) best = { file, mtimeMs: st.mtimeMs };
    }
    return best ? best.file : null;
}

/**
 * The tool names installed under `compatibilitytools.d/` (each tool's `compatibilitytool.vdf` `compat_tools` keys, + the folder name).
 * Valve's own tools (`proton_11`, `proton_experimental` …) are not here — Steam manages them.
 * @param {string} steamRoot @returns {Set<string>}
 */
function installedCompatTools(steamRoot) {
    const names = new Set();
    const dir = path.join(steamRoot, 'compatibilitytools.d');
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return names; }
    for (const e of entries) {
        if (!e.isDirectory() && !e.isSymbolicLink()) continue;
        names.add(e.name);
        try {
            const tools = vdfGet(parseVdf(fs.readFileSync(path.join(dir, e.name, 'compatibilitytool.vdf'), 'utf8')), 'compatibilitytools', 'compat_tools');
            if (tools && typeof tools === 'object') for (const k of Object.keys(tools)) names.add(k);
        } catch { /* no manifest — the folder name stays */ }
    }
    return names;
}

/**
 * The Steam config, re-read only when one of the files changed (mtime).
 * @returns {(steamRoot: string) => { launchOptions: Record<string, string>, compatTools: Record<string, string>, localConfigFound: boolean }}
 */
function createSteamConfigReader() {
    let cache = { key: '', value: { launchOptions: {}, compatTools: {}, localConfigFound: false } };
    return function readSteamConfig(steamRoot) {
        const local = newestLocalConfig(steamRoot);
        const configFile = path.join(steamRoot, 'config', 'config.vdf');
        const cst = statOrNull(configFile);
        const lst = local ? statOrNull(local) : null;
        const key = `${steamRoot}|${local}|${lst ? lst.mtimeMs : 0}|${cst ? cst.mtimeMs : 0}`;
        if (key === cache.key) return cache.value;
        const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
        const value = {
            launchOptions: local ? parseLaunchOptions(read(local)) : {},
            compatTools: cst ? parseCompatToolMapping(read(configFile)) : {},
            localConfigFound: !!lst,
        };
        cache = { key, value };
        return value;
    };
}

/** The Steam library folders: the root + the `path`s of its `libraryfolders.vdf`. @param {string} steamRoot */
function libraryRoots(steamRoot) {
    let paths = [];
    try { paths = parseLibraryFolders(fs.readFileSync(path.join(steamRoot, 'steamapps', 'libraryfolders.vdf'), 'utf8')); } catch { /* none */ }
    return [...new Set([steamRoot, ...paths])];
}

/**
 * The Proton tool a game runs with: its own mapping; without one, Steam's default (`"0"`) — but only for a game that already has a
 * Proton prefix (`steamapps/compatdata/<appid>`: a native Linux game has none) — in ANY library: Steam keeps the prefix in the game's
 * own library (a game on a second drive has it there). `null` = not a Proton game (as far as can be seen).
 * @param {string} steamRoot @param {string} appid @param {Record<string, string>} compatTools
 * @returns {{ name: string, installed: boolean }|null} `name: ''` = Steam's own default Proton (no mapping at all)
 */
function steamCompatToolOf(steamRoot, appid, compatTools) {
    const own = compatTools[appid];
    let name = own || '';
    if (!own) {
        if (!libraryRoots(steamRoot).some((r) => statOrNull(path.join(r, 'steamapps', 'compatdata', appid)))) return null;
        name = compatTools['0'] || '';
    }
    const custom = !!name && !/^proton_|^proton-|^steamlinuxruntime/i.test(name);
    return { name, installed: !custom || installedCompatTools(steamRoot).has(name) };
}

module.exports = {
    steamUserDirs, parseLaunchOptions, parseCompatToolMapping, newestLocalConfig, installedCompatTools, createSteamConfigReader,
    steamCompatToolOf,
};
