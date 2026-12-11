'use strict';

// Reads what tools/rom-dedupe decides from: RetroArch's system playlists, the ROM files its history / favorites point at, its save / system
// folders and the ROM files with a save, the copies the launcher keeps a per-ROM setting for (+ its game folder), the folders holding a
// disc sheet, the disk images an `.m3u` lists, and the on-disk identity of the candidates.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { listPlaylistFiles, systemNameFromFile } = require('../../lib/launchers/retroarch-library.js');
const { splitArchivePath } = require('../../lib/launchers/shared/libretro-archive-path.js');
const { romFileStems } = require('../../lib/launchers/shared/rom-variants.js');
const { retroPreferences } = require('../../lib/games/retroarch-lists.js');
const { cfgValue } = require('../../lib/emu-config/ini-text.js');
const { resolveConfigDir } = require('../../lib/emu-config/config-dir.js');
const { SHEET_EXTS, TRACK_EXTS } = require('./dedupe-plan.js');
const { fileIdentity } = require('./rom-identity.js');

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const itemsOf = (data) => (data && Array.isArray(data.items) ? data.items : []);

/** @param {string} playlistsDir → the system playlists (`builtin/` is not among them) + the unparsable ones */
function loadPlaylists(playlistsDir) {
    const playlists = [];
    const broken = [];
    for (const name of listPlaylistFiles(playlistsDir)) {
        const file = path.join(playlistsDir, name);
        try {
            playlists.push({ file, system: systemNameFromFile(name), items: itemsOf(readJson(file)) });
        } catch (err) {
            broken.push(file);
        }
    }
    return { playlists, broken };
}

// RetroArch keeps them in `playlists/builtin/` (older versions: next to retroarch.cfg).
const HISTORY_LISTS = [
    ['playlists', 'builtin', 'content_history.lpl'], ['playlists', 'builtin', 'content_favorites.lpl'],
    ['content_history.lpl'], ['content_favorites.lpl'],
];

/** @param {string} retroarchDir → the ROM files (archive, not member) RetroArch's history / favorites point at */
function historyFiles(retroarchDir) {
    const out = new Set();
    for (const parts of HISTORY_LISTS) {
        let data;
        try { data = readJson(path.join(retroarchDir, ...parts)); } catch (err) { continue; }
        for (const it of itemsOf(data)) if (it && typeof it.path === 'string') out.add(splitArchivePath(it.path).file);
    }
    return out;
}

/** RetroArch's save + state folders and its system (firmware) folder, from `retroarch.cfg` (missing → the defaults). */
function retroarchFolders(retroarchDir, homeDir = os.homedir()) {
    let cfg = '';
    try { cfg = fs.readFileSync(path.join(retroarchDir, 'retroarch.cfg'), 'utf8'); } catch (err) { /* the defaults */ }
    const dir = (key, def) => resolveConfigDir(cfgValue(cfg, key), retroarchDir, path.join(retroarchDir, def), homeDir);
    return {
        saveDirs: [dir('savefile_directory', 'saves'), dir('savestate_directory', 'states')],
        systemDir: dir('system_directory', 'system'),
    };
}

// A save / state file → the ROM file name it belongs to (lower case), else null: `Zoop (USA).srm`, `Zoop (USA).state3`, `….state.auto`.
const SAVE_NAME_RE = /^(.+?)\.(?:srm|sav|sra|eep|fla|mpk|rtc|mcr|state\d*(?:\.auto)?)$/i;
const saveStem = (name) => { const m = SAVE_NAME_RE.exec(name); return m ? m[1].toLowerCase() : null; };

/** The save stems of a folder (+ its subfolders when `depth` > 0: RetroArch sorts saves into per-core folders). */
function saveStemsIn(dir, depth, out = new Set()) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { return out; }
    for (const e of entries) {
        if (e.isDirectory() && depth > 0) saveStemsIn(path.join(dir, e.name), depth - 1, out);
        else if (e.isFile() && saveStem(e.name)) out.add(saveStem(e.name));
    }
    return out;
}

/**
 * The candidates that have a save — one named like the file (archive or member) in RetroArch's save / state folders or right next to it.
 * @param {string[]} candidates @param {Map<string, import('./dedupe-plan.js').RomFile>} files @param {string[]} saveDirs
 */
function filesWithSaves(candidates, files, saveDirs) {
    const central = new Set();
    for (const d of saveDirs) saveStemsIn(d, 1, central);
    const besideCache = new Map();
    const beside = (dir) => {
        if (!besideCache.has(dir)) besideCache.set(dir, saveStemsIn(dir, 0));
        return besideCache.get(dir);
    };
    return new Set(candidates.filter((file) => files.get(file).refs.some((r) => {
        const { archive, member } = romFileStems(r.path);
        return [archive, member].some((stem) => stem && (central.has(stem) || beside(path.dirname(file)).has(stem)));
    })));
}

/**
 * The launcher's config (missing / broken → nothing): the ROM files with a per-ROM setting + its game folder.
 * @param {string} configFile
 */
function launcherChoices(configFile) {
    let cfg = {};
    try { cfg = readJson(configFile) || {}; } catch (err) { /* no launcher config on this machine */ }
    const get = (key, def) => (Object.prototype.hasOwnProperty.call(cfg, key) ? cfg[key] : def);
    const settingFiles = new Set([...retroPreferences({ get }).paths].map((p) => splitArchivePath(p).file));
    const romRoot = typeof cfg.romRoot === 'string' && cfg.romRoot ? path.resolve(cfg.romRoot) : '';
    return { settingFiles, romRoot };
}

/** The folders of the playlists' track-type files (`.bin` …) that also hold a disc sheet (`.cue` …). */
function sheetDirsOf(playlists) {
    const dirs = new Set();
    for (const pl of playlists) {
        for (const it of pl.items) {
            if (!it || typeof it.path !== 'string') continue;
            const { file } = splitArchivePath(it.path);
            if (TRACK_EXTS.has(path.extname(file).toLowerCase())) dirs.add(path.dirname(file));
        }
    }
    const out = new Set();
    for (const dir of dirs) {
        try {
            if (fs.readdirSync(dir).some((n) => SHEET_EXTS.has(path.extname(n).toLowerCase()))) out.add(dir);
        } catch (err) { /* a missing folder holds no sheet */ }
    }
    return out;
}

// One `.m3u` line → the disk file it lists (relative to the m3u's folder; RetroArch's `file|label` form), or null for a comment / blank.
function m3uEntryFile(line, dir) {
    const entry = line.trim().split('|')[0].trim();
    return entry && !entry.startsWith('#') ? path.resolve(dir, entry) : null;
}

/** The disk images the `.m3u` files of the playlists' ROM folders list (a multi-disk game: moving one leaves the m3u pointing at nothing). */
function m3uListedFiles(playlists) {
    const dirs = new Set();
    for (const pl of playlists) {
        for (const it of pl.items) if (it && typeof it.path === 'string') dirs.add(path.dirname(splitArchivePath(it.path).file));
    }
    const out = new Set();
    for (const dir of dirs) {
        let names = [];
        try { names = fs.readdirSync(dir).filter((n) => path.extname(n).toLowerCase() === '.m3u'); } catch (err) { continue; }
        for (const name of names) {
            let text = '';
            try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch (err) { continue; }
            for (const line of text.split(/\r?\n/)) {
                const file = m3uEntryFile(line, dir);
                if (file) out.add(file);
            }
        }
    }
    return out;
}

/**
 * The on-disk identity of every candidate (one at a time — the ROM folders may be on NFS).
 * @param {string[]} candidates @param {Map<string, import('./dedupe-plan.js').RomFile>} files
 * @param {(done: number, total: number) => void} [onProgress]
 */
async function readIdentities(candidates, files, onProgress) {
    const out = new Map();
    for (const file of candidates) {
        const whole = files.get(file).refs.some((r) => !r.member);
        out.set(file, await fileIdentity(file, { whole }));
        if (onProgress) onProgress(out.size, candidates.length);
    }
    return out;
}

module.exports = {
    loadPlaylists, historyFiles, retroarchFolders, filesWithSaves, launcherChoices, sheetDirsOf, m3uListedFiles, readIdentities, saveStem,
};
