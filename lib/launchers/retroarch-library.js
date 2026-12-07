// @ts-check
'use strict';

// RetroArch ROM discovery: RetroArch ITSELF maintains a scanned playlist JSON per system (`playlists/<System>.lpl`: `path`,
// `label`) — that is the authoritative ROM list, no own folder walk / extension → core table. Size gotcha: the playlists hold
// ~15,700 items together, so the module returns a per-system SUMMARY (`findSystemCounts`), the browsable list is separate
// (drill-down). Background: docs/dev/launchers/retroarch.md

const fs = require('fs');
const os = require('os');
const path = require('path');
const { appConfigRoot, flatpakAppFilesDirs } = require('../xdg.js');
const { createTtlCache, GAMES_CACHE_TTL_MS } = require('../ttl-cache.js');
const { ensureCoversForEntries } = require('./shared/cover-cache.js');
const {
    libretroThumbLabel, libretroThumbnailUrl, fetchLibretroThumbnail, LIBRETRO_THUMB_BASE,
} = require('./shared/libretro-thumbs.js');
const { countRomEntries } = require('./shared/rom-variants.js');

// The { label, path } entries from the content of an .lpl playlist JSON ("core_path": "DETECT" means RetroArch's own content
// database picks the core at launch — so there is no separate core-mapping table here).
const isPlaylistItem = (it) => !!it && typeof it === 'object' && typeof it.path === 'string';

function parsePlaylist(playlistText) {
    const data = typeof playlistText === 'string' ? JSON.parse(playlistText) : playlistText;
    // A single non-object item of a corrupt / hand-edited `.lpl` must not drop the whole system
    // (the caller's try would otherwise return an empty list).
    const items = Array.isArray(data && data.items) ? data.items.filter(isPlaylistItem) : [];
    return items.map((it) => ({ label: it.label, path: it.path }));
}

function systemNameFromFile(fileName) {
    return fileName.replace(/\.lpl$/, '');
}

// Only for the ROM COUNT (findSystemCounts): counts the occurrences of the `"path"` key in the raw text, WITHOUT `JSON.parse` — an
// .lpl may hold 5000+ objects, a full parse means a memory peak + GC on every call. The .lpl contains exactly one `"path":` per item
// and no `path` among the top-level keys — the count is exact. The fields + sorting (findGamesForSystem) still need `parsePlaylist`.
const PLAYLIST_PATH_KEY_RE = /"path"\s*:/g;
function countPlaylistItems(playlistText) {
    const m = String(playlistText).match(PLAYLIST_PATH_KEY_RE);
    return m ? m.length : 0;
}

// The items' `label` values from the raw text, the same way (no `JSON.parse` of the whole file; `label_display_mode` is a different key).
const PLAYLIST_LABEL_RE = /"label"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
function playlistLabels(playlistText) {
    const out = [];
    for (const m of String(playlistText).matchAll(PLAYLIST_LABEL_RE)) {
        let label = m[1];
        if (label.includes('\\')) {
            try { label = JSON.parse(`"${label}"`); } catch (err) { /* keep the raw text */ }
        }
        out.push(label);
    }
    return out;
}

// The number of entries the Games panel shows for a playlist: the copies of the same ROM count once, with `grouped` the variants of a title
// too (lib/launchers/shared/rom-variants.js — the same collapse `lib/games/retroarch-lists.js` applies to the lists). An item without a
// `label` key counts on its own.
function countPlaylistGames(playlistText, { grouped = false } = {}) {
    const labels = playlistLabels(playlistText);
    return countRomEntries(labels, { grouped }) + Math.max(0, countPlaylistItems(playlistText) - labels.length);
}

// The flatpak app ID appears in code ONLY here (matches `flathubId` in `data/launcher-catalog.json` —
// test/contracts/flatpak-ids.test.js); import this constant elsewhere.
const RETROARCH_FLATPAK_ID = 'org.libretro.RetroArch';

function retroarchConfigRoot() {
    return appConfigRoot(RETROARCH_FLATPAK_ID, 'retroarch'); // native: ~/.config/retroarch
}

// The playlists/ folder does NOT contain only .lpl files (e.g. "logs"/"builtin" subfolders exist on the machine) — only files with
// the .lpl extension are considered.
function listPlaylistFiles(playlistsDir) {
    let entries;
    try {
        entries = fs.readdirSync(playlistsDir, { withFileTypes: true });
    } catch (err) {
        return [];
    }
    return entries.filter((e) => e.isFile() && e.name.endsWith('.lpl')).map((e) => e.name);
}

// Game count per system (copies of the same ROM once; `grouped`: one per title) — see the size gotcha at the top of the file.
function findSystemCounts(retroarchRoot, { grouped = false } = {}) {
    const playlistsDir = path.join(retroarchRoot, 'playlists');
    const counts = [];
    for (const file of listPlaylistFiles(playlistsDir)) {
        let count;
        try {
            count = countPlaylistGames(fs.readFileSync(path.join(playlistsDir, file), 'utf8'), { grouped });
        } catch (err) {
            continue;
        }
        if (count) counts.push({ system: systemNameFromFile(file), count });
    }
    counts.sort((a, b) => a.system.localeCompare(b.system, 'hu'));
    return counts;
}

// The `.lpl` files are JSON (the biggest, NES, 5000+ items, only a few MB). On a much bigger (broken/foreign) file the synchronous
// `JSON.parse` would block the main event loop (the melonDS freeze lesson) — the fields need a real `JSON.parse` here, so we only
// guard with a SIZE limit. `countPlaylistItems()` is DELIBERATELY regex-based, without `JSON.parse`.
const MAX_PLAYLIST_BYTES = 64 * 1024 * 1024;

// The full ROM list of one system (entering the system in the Games panel, as a cover grid). Sorted by `label` (numeric,
// accent-insensitive — the `.lpl` order is reverse alphabetical with anomalies). Every entry gets a `cover` too — ONLY a thumbnail
// ALREADY on the LOCAL disk (`resolveRetroarchThumbnail`, only `fs.existsSync`, no network); filling in the MISSING covers is the job
// of the renderer's lazy, focus-near batched query + the `ensure-retroarch-game-covers` IPC.
function findGamesForSystem(retroarchRoot, system) {
    const playlistPath = path.join(retroarchRoot, 'playlists', `${system}.lpl`);
    let games;
    try {
        // Size check BEFORE readFileSync/JSON.parse — see MAX_PLAYLIST_BYTES above.
        if (fs.statSync(playlistPath).size > MAX_PLAYLIST_BYTES) return [];
        games = parsePlaylist(fs.readFileSync(playlistPath, 'utf8'));
    } catch (err) {
        return [];
    }
    return games
        .sort((a, b) => String(a.label).localeCompare(String(b.label), 'hu', { numeric: true, sensitivity: 'base' }))
        .map((g) => ({ ...g, cover: resolveRetroarchThumbnail(retroarchRoot, system, g.label) }));
}

// The FULL RetroArch ROM set to merge into the Games panel's "ALL" view — grouped by system (`[{ system, games: [{ label, path,
// cover }] }]`) so the system name is not repeated ~15,700 times over the IPC. Does NOT sort (the renderer sorts everything in one go
// with a single Intl.Collator) and no network: like `findGamesForSystem()`, `cover` is ONLY a thumbnail already on the LOCAL disk.
// A broken/oversized playlist is skipped (an empty system is left out of the output).
function findAllGames(retroarchRoot) {
    const playlistsDir = path.join(retroarchRoot, 'playlists');
    const out = [];
    for (const file of listPlaylistFiles(playlistsDir)) {
        const system = systemNameFromFile(file);
        let games;
        try {
            const playlistPath = path.join(playlistsDir, file);
            if (fs.statSync(playlistPath).size > MAX_PLAYLIST_BYTES) continue;
            games = parsePlaylist(fs.readFileSync(playlistPath, 'utf8'));
        } catch (err) {
            continue;
        }
        if (!games.length) continue;
        out.push({
            system,
            games: games.map((g) => ({ ...g, cover: resolveRetroarchThumbnail(retroarchRoot, system, g.label) })),
        });
    }
    return out;
}

// System name (the `.lpl` file name without extension) → file name of the INSTALLED core under `cores/`. The playlists'
// `default_core_path` is empty, so the table was built from the `cores/*.info` files (`display_name`/`systemname`/
// `supported_extensions`), only for the ACTUALLY installed cores. Anything missing (e.g. PSP) has no core — PSP is handled by the
// PPSSPP launcher.
const SYSTEM_CORES = {
    'DOS': 'dosbox_pure_libretro.so',
    'MAME 2003-Plus': 'mame2003_plus_libretro.so',
    'Nintendo - Family Computer Disk System': 'mesen_libretro.so',
    'Nintendo - Nintendo 64': 'mupen64plus_next_libretro.so',
    'Nintendo - Nintendo Entertainment System': 'mesen_libretro.so',
    'Nintendo - Super Nintendo Entertainment System': 'mednafen_supafaust_libretro.so',
    'Sega - Game Gear': 'genesis_plus_gx_libretro.so',
    'Sega - Master System - Mark III': 'genesis_plus_gx_libretro.so',
    'Sega - Mega Drive - Genesis': 'genesis_plus_gx_libretro.so',
    'Sega - SG-1000': 'genesis_plus_gx_libretro.so',
    'Sony - PlayStation': 'mednafen_psx_hw_libretro.so',
};

function coreForSystem(system) {
    return SYSTEM_CORES[system] || null;
}

// The systems one core file serves in the table (Genesis Plus GX: four) — the reverse lookup of retroarch-history.js.
function systemsForCore(coreFile) {
    return Object.keys(SYSTEM_CORES).filter((system) => SYSTEM_CORES[system] === coreFile);
}

// A system name usable as ONE folder of `thumbnails/` (a core's display name may hold a `/`: "Nintendo - SNES / SFC" made nested folders).
function isSystemDirName(system) {
    return typeof system === 'string' && system !== '' && system !== '.' && system !== '..' && !/[/\\]/.test(system);
}

// Location of the scanned boxarts: `thumbnails/<System>/Named_Boxarts/<label>.png` (`<label>` with RetroArch's file-name cleanup: the
// `& * / : ` < > ? |` characters replaced by `_`). Used by the recently played strips (`launch-retroarch-game` puts it into the `cover` field
// of `recentGames`); no image → null. The rule is shared with the download (shared/libretro-thumbs.js).
const retroarchThumbnailLabel = libretroThumbLabel;

function resolveRetroarchThumbnail(retroarchRoot, system, label) {
    if (!isSystemDirName(system)) return null;
    const file = retroarchThumbnailPath(retroarchRoot, system, label);
    try {
        return fs.existsSync(file) ? file : null;
    } catch (err) {
        return null;
    }
}

// The portrait boxart only: libretro's `Named_Snaps` / `Named_Titles` are in-game pictures, not landscape covers — never the details'
// `hero` (user decision 2026-12-05, lib/games/metadata/game-metadata.js).
function retroarchThumbnailPath(retroarchRoot, system, label) {
    return path.join(
        retroarchRoot, 'thumbnails', system, 'Named_Boxarts', `${retroarchThumbnailLabel(label)}.png`,
    );
}

// RetroArch's public, static thumbnail store (`libretroThumbnailUrl`, same layout as the local `thumbnails/` folder) + its GitHub
// mirror: lib/launchers/shared/libretro-thumbs.js.

// Downloads the missing covers of the `findRecentGames()` output from the libretro thumbnail server (or its mirror) into RetroArch's OWN
// `thumbnails/<System>/Named_Boxarts/` folder (so the RetroArch UI sees them too, and `resolveRetroarchThumbnail()` finds them
// synchronously next time — no 2nd search location). `download(url, destPath) => Promise<boolean>` is injected (the test mocks it, no
// network; main passes `downloadFile` of `lib/net.js`). Entries that already have a cover / no system are skipped; on success
// `entry.cover` is set IN PLACE. Returns the number actually downloaded. Best effort — does not throw.
// `thumbIndex` (lib/launchers/shared/libretro-thumb-index.js) gives the remote name — label, ROM file name (`params.path`) or the short
// name, as the repo lists it; a game its listing has no picture for is not requested at all. Without it: the label only.
/**
 * @param {string} retroarchRoot
 * @param {import('../types.js').RecentGameEntry[]} entries
 * @param {{ download?: (url: string, destPath: string) => Promise<boolean>, log?: import('../types.js').Logger,
 *   thumbIndex?: { namesFor: (system: string, item: { label: string, romPath?: string }) => Promise<{ names: string[], mirrorOnly: boolean } | null> } }} [opts]
 */
async function ensureRecentThumbnails(retroarchRoot, entries, { download, log = () => {}, thumbIndex } = {}) {
    return ensureCoversForEntries(entries, {
        hasKey: (e) => !!(e && e.params && isSystemDirName(e.params.system) && e.name),
        destPath: (e) => retroarchThumbnailPath(retroarchRoot, e.params.system, e.name),
        fetch: async (e, dest) => {
            const system = e.params.system;
            const remote = thumbIndex ? await thumbIndex.namesFor(system, { label: e.name, romPath: e.params.path }) : null;
            if (thumbIndex && !remote) return false;
            return fetchLibretroThumbnail({ download, system, label: e.name, dest, ...(remote || {}) });
        },
        logKey: (e) => e.name,
        logLabel: 'RetroArch',
        download,
        log,
    });
}

// FULL path of the core .so, or null if the table has no entry for it OR the file is not actually on disk (the table and the actually
// installed cores may drift apart after a future RetroArch update/core removal). Core location: the config root's `cores/` (flatpak
// AND the native online updater), for a native distro package the system libretro folder (⚠️ not verified on the machine).
const SYSTEM_CORE_DIRS = ['/usr/lib/x86_64-linux-gnu/libretro', '/usr/lib/libretro', '/usr/lib64/libretro'];

function corePathForSystem(retroarchRoot, system, systemDirs = SYSTEM_CORE_DIRS, infoDirs = retroarchInfoDirs()) {
    const core = coreForSystem(system);
    if (core) {
        for (const dir of [path.join(retroarchRoot, 'cores'), ...systemDirs]) {
            const fullPath = path.join(dir, core);
            if (fs.existsSync(fullPath)) return fullPath;
        }
    }
    return installedCoreForSystem(retroarchRoot, system, infoDirs);
}

// The core info files (`<core>.info`: `database = "System A|System B"`) — the flatpak ships them in its own `share/libretro/info` (both
// install roots), the online updater / a native install keeps them next to the cores or in `/usr/share/libretro/info`.
function retroarchInfoDirs(home = os.homedir()) {
    return [...flatpakAppFilesDirs(RETROARCH_FLATPAK_ID, home).map((files) => path.join(files, 'share', 'libretro', 'info')), '/usr/share/libretro/info'];
}

/** The systems of a core info file's `database` line. @param {string} infoText @returns {string[]} */
function coreInfoDatabases(infoText) {
    const m = /^database\s*=\s*"([^"]*)"/m.exec(String(infoText || ''));
    return m ? m[1].split('|').map((s) => s.trim()).filter(Boolean) : [];
}

// Fallback of the fixed table: the first INSTALLED core (`cores/*_libretro.so`, by name) whose info file names the system — so a core
// downloaded with RetroArch's own online updater (e.g. Snes9x instead of the table's Beetle Supafaust) launches the system's games too.
function installedCoreForSystem(retroarchRoot, system, infoDirs = retroarchInfoDirs()) {
    const coresDir = path.join(retroarchRoot, 'cores');
    let cores;
    try {
        cores = fs.readdirSync(coresDir).filter((f) => f.endsWith('_libretro.so')).sort();
    } catch (err) {
        return null;
    }
    for (const core of cores) {
        const infoName = core.replace(/\.so$/, '.info');
        for (const dir of [coresDir, path.join(retroarchRoot, 'info'), ...infoDirs]) {
            let text;
            try {
                text = fs.readFileSync(path.join(dir, infoName), 'utf8');
            } catch (err) {
                continue;
            }
            if (coreInfoDatabases(text).includes(system)) return path.join(coresDir, core);
            break; // the first info file found is the core's
        }
    }
    return null;
}

// TTL-cached variants for the games-panel IPCs (called by main) — the raw functions stay pure for tests.
const findSystemCountsCached = createTtlCache(findSystemCounts, GAMES_CACHE_TTL_MS);
const findGamesForSystemCached = createTtlCache(findGamesForSystem, GAMES_CACHE_TTL_MS);

module.exports = {
    RETROARCH_FLATPAK_ID,
    findAllGames,
    parsePlaylist,
    countPlaylistItems,
    countPlaylistGames,
    playlistLabels,
    systemNameFromFile,
    listPlaylistFiles,
    findSystemCounts,
    findSystemCountsCached,
    findGamesForSystem,
    findGamesForSystemCached,
    MAX_PLAYLIST_BYTES,
    coreForSystem,
    systemsForCore,
    isSystemDirName,
    corePathForSystem,
    coreInfoDatabases,
    installedCoreForSystem,
    retroarchInfoDirs,
    retroarchThumbnailLabel,
    resolveRetroarchThumbnail,
    retroarchThumbnailPath,
    libretroThumbnailUrl,
    ensureRecentThumbnails,
    LIBRETRO_THUMB_BASE,
    retroarchConfigRoot,
};
