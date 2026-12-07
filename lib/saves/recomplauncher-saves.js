// @ts-check
'use strict';

// The save places of the RecompLauncher games (native PC recomps), as RecompLauncher itself names them — its `saves.rs` `spots`: the
// developer's `recomplauncher.json` in the game's folder (else the catalog's copy of it), the player's own picks in its `library.json` —
// plus `KNOWN_RECOMP_SAVES` for a recomp that names none (verified on the machine). The templates (`{install}`, `{data}`, `{local}` …)
// are resolved as its `profile::fill` does on Linux. All I/O async. Details: docs/dev/launchers/recomplauncher.md
//
// Read from its source (src-tauri/src/{saves,profile,cloud,library}.rs, 0.90 beta, 2026-12) and checked against the machine: HeyListen
// names `{local}/heylisten/save` → `~/.local/share/heylisten/save` (RecompLauncher's own copy of it, `.backups/heylisten/saves/*.zip`,
// holds the same files); TotK Recomp names nothing and keeps `profile/` beside its program.

const fsp = require('fs/promises');
const path = require('path');
const { flatpakConfigRoot, flatpakDataRoot } = require('../xdg.js');
const { readUserDirs } = require('../launchers/rom-access.js');
const { RECOMPLAUNCHER_FLATPAK_ID, readCatalogIndex, profileSaves } = require('../launchers/recomplauncher-library.js');

// Its Tauri identifier = its data folder's name under the data home (the same for every variant).
const DATA_DIR_NAME = 'com.recomplauncher.app';
// `{data}` = this folder inside the game's folder (`profile::DATA_DIR`).
const GAME_DATA_DIR = 'recompdata';

// A recomp that names no save place (neither its own file nor the catalog — RecompLauncher then backs nothing up): the places seen on
// the machine. TotK Recomp: its profile is beside its program; `account.uid` is the save folder's name (byte-reversed), so a restore
// onto a new install needs it too. Its `save-backup/` (its own copies) and `save-tx/` (a write in progress) are left out.
/** @type {Record<string, string[]>} */
const KNOWN_RECOMP_SAVES = {
    'totk-pc-recomp': ['{install}/profile/save', '{install}/profile/account.uid'],
};

// What a whole `{data}` place holds besides saves (RecompLauncher's `NOT_SAVE_DIRS`): caches, logs, temp, its own work folders.
const NOT_SAVE_DIRS = new Set([
    'mods', 'shadercache', 'shader_cache', 'shaders', 'cache', 'caches', 'logs', 'log', 'crashdumps', 'dumps', 'screenshots', '.backups',
    'texture_packs', 'textures', 'packs', 'temp', 'tmp', '.recomplauncher-tmp', '.recomplauncher-game-update',
]);

// The placeholders a Windows game (through Proton) has in its prefix's user folder, not in Linux's — that prefix is not known here.
const WINDOWS_PLACES = new Set(['appdata', 'local', 'config', 'documents', 'home']);

const MAX_TEMPLATE_LEN = 1024;

/** @param {unknown} v @returns {string[]} */
function templateList(v) {
    return (Array.isArray(v) ? v : [])
        .filter((t) => typeof t === 'string' && t.trim() && t.length <= MAX_TEMPLATE_LEN)
        .map((t) => t.trim());
}

/**
 * The placeholder → folder map of one game on one variant (`profile::fill` on Linux: `{appdata}` = `{local}` = the data home).
 * @param {{ install: string, homeDir: string, local: string, config: string, documents: string }} o
 * @returns {Record<string, string>}
 */
function templateBases({ install, homeDir, local, config, documents }) {
    return { install, data: path.join(install, GAME_DATA_DIR), local, appdata: local, config, documents, home: homeDir };
}

/**
 * A template → an absolute path, or `null` when it can't be resolved here: an unknown / second placeholder (`{input:game}`), a relative
 * path, `..`, or a Windows place of a Proton game.
 * @param {string} template @param {Record<string, string>} bases @param {{ windowsGame?: boolean }} [o]
 * @returns {string|null}
 */
function resolveTemplate(template, bases, { windowsGame = false } = {}) {
    const t = String(template || '').replace(/\\/g, '/');
    const m = /^\{([a-z]+)\}(?=\/|$)/.exec(t);
    const rest = m ? t.slice(m[0].length) : t;
    if (rest.includes('{') || rest.split('/').includes('..')) return null;
    if (!m) return path.isAbsolute(t) ? path.normalize(t) : null;
    if (windowsGame && WINDOWS_PLACES.has(m[1])) return null;
    const base = bases[m[1]];
    return base ? path.join(base, rest) : null;
}

// `*` in the last part of a path → a case-insensitive pattern.
/** @param {string} glob */
function globRegExp(glob) {
    return new RegExp(`^${glob.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
}

/**
 * A resolved place → the paths to back up: the game's whole folder never (GBs of game files), a whole `{data}` without its caches
 * (`NOT_SAVE_DIRS`), a `*` pattern in the last part matched in its folder; missing ones are dropped later. Never throws.
 * @param {string} p @param {Record<string, string>} bases @returns {Promise<string[]>}
 */
async function expandPlace(p, bases) {
    if (p === bases.install) return [];
    const list = async (dir) => {
        try {
            return await fsp.readdir(dir);
        } catch {
            return [];
        }
    };
    if (p === bases.data) {
        return (await list(p)).filter((n) => !NOT_SAVE_DIRS.has(n.toLowerCase())).map((n) => path.join(p, n));
    }
    if (path.dirname(p).includes('*')) return [];
    const name = path.basename(p);
    if (!name.includes('*')) return [p];
    const re = globRegExp(name);
    return (await list(path.dirname(p))).filter((n) => re.test(n)).map((n) => path.join(path.dirname(p), n));
}

// `child` is `parent` or inside it (`/` holds everything).
/** @param {string} child @param {string} parent */
function isWithin(child, parent) {
    return child === parent || child.startsWith(parent.endsWith('/') ? parent : `${parent}/`);
}

// A path that holds a whole base folder (`{home}`, `{local}`, `/`, a player's pick of the home folder) is no save place.
/** @param {string} p @param {Record<string, string>} bases */
function tooBroad(p, bases) {
    return Object.entries(bases).some(([k, b]) => k !== 'data' && isWithin(b, p));
}

// Only the outermost of nested places (two sources naming a folder and one inside it): tar would store the files twice.
/** @param {string[]} paths */
function dropNested(paths) {
    const uniq = [...new Set(paths)];
    return uniq.filter((p) => !uniq.some((o) => o !== p && isWithin(p, o)));
}

async function readJson(file) {
    try {
        return JSON.parse(await fsp.readFile(file, 'utf8'));
    } catch {
        return null;
    }
}

/**
 * The installed games of one RecompLauncher data root (`library.json` `installed`) with what the save places need.
 * @param {string} root
 * @returns {Promise<Array<{ id: string, install: string, windowsGame: boolean, picks: string[] }>>}
 */
async function installedGames(root) {
    const lib = await readJson(path.join(root, 'library.json'));
    const installed = lib && lib.installed && typeof lib.installed === 'object' ? lib.installed : {};
    const out = [];
    for (const [id, g] of Object.entries(installed)) {
        if (!g || typeof g.path !== 'string' || !path.isAbsolute(g.path)) continue;
        const install = path.resolve(g.path);
        if (install === path.parse(install).root) continue;
        const exe = typeof g.exe === 'string' ? path.extname(g.exe).toLowerCase() : '';
        out.push({
            id,
            install,
            windowsGame: g.proton === true || ['.exe', '.bat', '.cmd'].includes(exe),
            // the player's own folders (Saves → Change / add): `save_place`, `save_override`, `more_save_places`
            picks: [...templateList([g.save_place, g.save_override]), ...templateList(g.more_save_places)],
        });
    }
    return out;
}

/**
 * The save templates of one installed game: its own file's (else the catalog's copy), the player's picks, our known places.
 * @param {{ id: string, install: string, picks: string[] }} game @param {string} root
 * @returns {Promise<string[]>}
 */
async function gameTemplates(game, root) {
    const own = await readJson(path.join(game.install, 'recomplauncher.json'));
    let named = templateList(profileSaves(own));
    if (!own) {
        const entry = readCatalogIndex(root).get(game.id);
        named = templateList(entry && entry.saves);
    }
    return [...new Set([...named, ...game.picks, ...(KNOWN_RECOMP_SAVES[game.id] || [])])];
}

/**
 * The candidate save paths of every RecompLauncher game, on BOTH variants (flatpak + native: the data home differs, so `{local}` too).
 * Missing paths are filtered by `detectSaveSources`. Never throws.
 * @param {{ homeDir: string }} o
 * @returns {Promise<string[]>}
 */
async function recomplauncherSavePaths({ homeDir }) {
    const documents = readUserDirs(homeDir).XDG_DOCUMENTS_DIR || path.join(homeDir, 'Documents');
    const variants = [
        { local: flatpakDataRoot(RECOMPLAUNCHER_FLATPAK_ID, '', homeDir), config: flatpakConfigRoot(RECOMPLAUNCHER_FLATPAK_ID, '', homeDir) },
        { local: path.join(homeDir, '.local', 'share'), config: path.join(homeDir, '.config') },
    ];
    const out = [];
    for (const { local, config } of variants) {
        const root = path.join(local, DATA_DIR_NAME);
        for (const game of await installedGames(root)) {
            const bases = templateBases({ install: game.install, homeDir, local, config, documents });
            for (const t of await gameTemplates(game, root)) {
                const p = resolveTemplate(t, bases, { windowsGame: game.windowsGame });
                if (p && !tooBroad(p, bases)) out.push(...await expandPlace(p, bases));
            }
        }
    }
    return dropNested(out);
}

module.exports = {
    KNOWN_RECOMP_SAVES, templateBases, resolveTemplate, expandPlace, tooBroad, dropNested, recomplauncherSavePaths,
};
