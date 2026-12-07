// @ts-check
'use strict';

// RetroArch's OWN "recently played" list (`playlists/builtin/content_history.lpl`) → `recentGames`-shaped entries for the Games strip.
// RetroArch fills an entry's `label` / `db_name` only for content it matched — a ROM launched from the COMMAND LINE (every launch from this
// launcher) or matched by no CRC gets EMPTY ones. Then the entry with the same `path` in the scanned system playlists gives the exact
// system + label (= the Games panel's key, the cover); only content in no playlist falls back to the file name + the core. Background:
// docs/dev/launchers/retroarch.md#recently-played

const fs = require('fs');
const path = require('path');
const { msToLaunchedAt } = require('../recent/recent-games.js');
const { splitArchivePath } = require('./shared/libretro-archive-path.js');
const { retroarchEntryKey } = require('../../shared/game-key.js');
const {
    parsePlaylist, listPlaylistFiles, systemNameFromFile, resolveRetroarchThumbnail, systemsForCore, MAX_PLAYLIST_BYTES,
} = require('./retroarch-library.js');

const isHistoryItem = (it) => !!it && typeof it === 'object' && typeof it.path === 'string';

// " (<core variant>)" off a core's display name: "Sony - PlayStation (Beetle PSX HW)" → "Sony - PlayStation". Not always the database
// name ("Nintendo - SNES / SFC (Beetle Supafaust)") — the last resort.
function systemFromCoreName(coreName) {
    if (!coreName) return null;
    return String(coreName).replace(/\s*\([^)]*\)\s*$/, '').trim() || null;
}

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

function findPlaylistEntry(retroarchRoot, romPath, preferSystems = []) {
    const playlistsDir = path.join(retroarchRoot, 'playlists');
    const files = listPlaylistFiles(playlistsDir);
    if (!files.length) return null;
    const sig = playlistsSignature(playlistsDir, files);
    const cacheKey = `${retroarchRoot}\n${romPath}`;
    const hit = resolved.get(cacheKey);
    if (hit && hit.sig === sig) return hit.entry;
    const systems = files.map(systemNameFromFile);
    const order = [...new Set([...preferSystems.filter((s) => systems.includes(s)), ...systems])];
    let entry = null;
    for (const system of order) {
        const file = path.join(playlistsDir, `${system}.lpl`);
        let games;
        try {
            if (fs.statSync(file).size > MAX_PLAYLIST_BYTES) continue;
            games = parsePlaylist(fs.readFileSync(file, 'utf8'));
        } catch {
            continue;
        }
        const game = games.find((g) => g.path === romPath && typeof g.label === 'string' && g.label);
        if (game) {
            entry = { system, label: game.label };
            break;
        }
    }
    if (resolved.size >= RESOLVED_MAX) resolved.clear();
    resolved.set(cacheKey, { sig, entry });
    return entry;
}

// The most recently played (at most `max`) ROMs, as `recentGames` entries — RetroArch inserts at the START of the list. The `.lpl` has no
// per-entry timestamp; the file mtime ≈ the last RetroArch launch (the history is rewritten on every launch). Entry i gets
// `mtime - i*1000` — the order within the list is stable, and the global "Continue" merge approximates chronology.
function findRecentGames(retroarchRoot, max = 3) {
    const histPath = path.join(retroarchRoot, 'playlists', 'builtin', 'content_history.lpl');
    let items;
    try {
        items = parseContentHistory(fs.readFileSync(histPath, 'utf8'), {
            max,
            findEntry: (romPath, prefer) => findPlaylistEntry(retroarchRoot, romPath, prefer),
        });
    } catch {
        return [];
    }
    let mtimeMs = Date.now();
    try { mtimeMs = fs.statSync(histPath).mtimeMs; } catch { /* keep now */ }
    return items.map((it, i) => ({
        key: retroarchEntryKey(it.system, it.label),
        name: it.label,
        cover: resolveRetroarchThumbnail(retroarchRoot, it.system, it.label),
        kind: 'retroarch',
        params: { system: it.system, path: it.path },
        lastLaunchedAt: msToLaunchedAt(mtimeMs - i * 1000),
    }));
}

module.exports = { parseContentHistory, systemFromCoreName, labelFromPath, findPlaylistEntry, findRecentGames };
