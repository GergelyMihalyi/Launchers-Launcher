// @ts-check
'use strict';

// RetroArch's OWN "recently played" list (`playlists/builtin/content_history.lpl`) → `recentGames`-shaped entries, in its order (their
// times: lib/launchers/retroarch-recent.js).
// RetroArch fills an entry's `label` / `db_name` only for content it matched — a ROM launched from the COMMAND LINE (every launch from this
// launcher) or matched by no CRC gets EMPTY ones. Then the entry with the same `path` in the scanned system playlists gives the exact
// system + label (= the Games panel's key, the cover); only content in no playlist falls back to the file name + the core. Background:
// docs/dev/launchers/retroarch.md#recently-played

const fs = require('fs');
const path = require('path');
const { splitArchivePath } = require('./shared/libretro-archive-path.js');
const { retroarchEntryKey } = require('../../shared/game-key.js');
const {
    parsePlaylist, listPlaylistFiles, systemNameFromFile, resolveRetroarchThumbnail, MAX_PLAYLIST_BYTES,
} = require('./retroarch-library.js');
const { systemsForCore, systemFromCoreName } = require('./retroarch-cores.js');

const isHistoryItem = (it) => !!it && typeof it === 'object' && typeof it.path === 'string';

// The ROM's file name without extension — the member's for a ROM inside an archive (`<archive>.zip#<member>`).
function labelFromPath(p) {
    if (!p) return null;
    const { file, member } = splitArchivePath(String(p));
    const stem = path.basename(member || file).replace(/\.[^./\\]+$/, '');
    return stem || null;
}

/**
 * The history items (at most `max`) as `{ label, path, system }`. An item RetroArch did not name (`label` / `db_name` empty) is looked up
 * by its path (`findEntry(path, preferSystems)` → `{ system, label } | null`); not found → the file name + the system of its core (the one
 * system of `core_path` in `SYSTEM_CORES`, else `core_name` without the variant — may be wrong for a multi-system core). Pure.
 * @param {string|object} historyText
 * @param {{ findEntry?: ((romPath: string, preferSystems: string[]) => ({ system: string, label: string } | null)) | null, max?: number }} [opts]
 */
function parseContentHistory(historyText, { findEntry = null, max = Infinity } = {}) {
    const data = typeof historyText === 'string' ? JSON.parse(historyText) : historyText;
    const items = Array.isArray(data && data.items) ? data.items.filter(isHistoryItem) : [];
    return items.slice(0, Math.max(0, max)).map((it) => {
        const dbSystem = it.db_name ? String(it.db_name).replace(/\.lpl$/, '') : null;
        if (it.label && dbSystem) return { label: it.label, path: it.path, system: dbSystem };
        const coreSystems = systemsForCore(path.basename(String(it.core_path || '')));
        const fromCoreName = systemFromCoreName(it.core_name);
        const prefer = [dbSystem, ...coreSystems, fromCoreName].filter(Boolean);
        const found = findEntry ? findEntry(it.path, prefer) : null;
        if (found) return { label: found.label, path: it.path, system: found.system };
        return {
            label: it.label || labelFromPath(it.path),
            path: it.path,
            system: dbSystem || (coreSystems.length === 1 ? coreSystems[0] : fromCoreName),
        };
    });
}

// ROM path → its scanned playlist entry, remembered until a playlist changes (names + mtimes + sizes). The preferred systems' playlists
// are read first (the core's own — one ~4 ms parse for the 4,500-item SNES list), then the rest; a path in none is remembered as null.
const resolved = new Map();
const RESOLVED_MAX = 200;

function playlistsSignature(playlistsDir, files) {
    return files.map((f) => {
        try {
            const st = fs.statSync(path.join(playlistsDir, f));
            return `${f}:${st.mtimeMs}:${st.size}`;
        } catch {
            return f;
        }
    }).join('|');
}

// One lookup round (one history read): the playlist list + signature taken once, each playlist parsed at most once into a path → label
// map — every unlabeled item of the history (all of this launcher's launches) used to list, stat and parse them again.
/** @param {string} retroarchRoot @returns {(romPath: string, preferSystems?: string[]) => ({ system: string, label: string } | null)} */
function createPlaylistLookup(retroarchRoot) {
    const playlistsDir = path.join(retroarchRoot, 'playlists');
    const files = listPlaylistFiles(playlistsDir);
    const sig = files.length ? playlistsSignature(playlistsDir, files) : '';
    const systems = files.map(systemNameFromFile);
    /** @type {Map<string, Map<string, string>>} system → ROM path → label */
    const parsed = new Map();

    /** @param {string} system */
    function labelsOf(system) {
        let labels = parsed.get(system);
        if (labels) return labels;
        labels = new Map();
        const file = path.join(playlistsDir, `${system}.lpl`);
        try {
            if (fs.statSync(file).size <= MAX_PLAYLIST_BYTES) {
                for (const g of parsePlaylist(fs.readFileSync(file, 'utf8'))) {
                    if (typeof g.label === 'string' && g.label && !labels.has(g.path)) labels.set(g.path, g.label);
                }
            }
        } catch { /* unreadable → no entries */ }
        parsed.set(system, labels);
        return labels;
    }

    return (romPath, preferSystems = []) => {
        if (!files.length) return null;
        const cacheKey = `${retroarchRoot}\n${romPath}`;
        const hit = resolved.get(cacheKey);
        if (hit && hit.sig === sig) return hit.entry;
        const order = [...new Set([...preferSystems.filter((s) => systems.includes(s)), ...systems])];
        let entry = null;
        for (const system of order) {
            const label = labelsOf(system).get(romPath);
            if (label) {
                entry = { system, label };
                break;
            }
        }
        if (resolved.size >= RESOLVED_MAX) resolved.clear();
        resolved.set(cacheKey, { sig, entry });
        return entry;
    };
}

// The history (at most `max` items, newest first — RetroArch inserts at the START) as `recentGames` entries WITHOUT a time + the file's
// mtime: the `.lpl` has no per-entry time, lib/launchers/retroarch-recent.js gives them. No / broken history → no entries.
/** @param {string} retroarchRoot @param {number} max @returns {{ entries: Omit<import('../types.js').RecentGameEntry, 'lastLaunchedAt'>[], mtimeMs: number }} */
function readHistoryEntries(retroarchRoot, max) {
    const histPath = path.join(retroarchRoot, 'playlists', 'builtin', 'content_history.lpl');
    let items;
    try {
        items = parseContentHistory(fs.readFileSync(histPath, 'utf8'), { max, findEntry: createPlaylistLookup(retroarchRoot) });
    } catch {
        return { entries: [], mtimeMs: 0 };
    }
    let mtimeMs = 0;
    try { mtimeMs = fs.statSync(histPath).mtimeMs; } catch { /* unknown */ }
    const entries = items.map((it) => ({
        key: retroarchEntryKey(it.system, it.label),
        name: it.label,
        cover: resolveRetroarchThumbnail(retroarchRoot, it.system, it.label),
        kind: 'retroarch',
        params: { system: it.system, path: it.path },
    }));
    return { entries, mtimeMs };
}

module.exports = { parseContentHistory, labelFromPath, createPlaylistLookup, readHistoryEntries };
