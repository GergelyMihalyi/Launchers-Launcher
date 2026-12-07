// @ts-check
'use strict';

// Dolphin (GameCube / Wii emulator) installed disc-image discovery.
// The scan folders come from the `[General]` `ISOPath0..N` + `RecursiveISOPaths` keys of Dolphin's `Dolphin.ini` (host-side paths
// because of the flatpak's `host:ro`; `translateFlatpakDocPath` covers the in-sandbox form).
// Title + Game ID from the disc's native header (`dolphin-disc.js`: `.iso`/`.gcm`, `.wbfs`, `.rvz`/`.wia`, `.gcz`, `.ciso`); a
// `.wad` (WiiWare / channel package) only gets a file-name based title (accepted limitation).
// Cover: Dolphin's own GameTDB cache FIRST, otherwise downloaded into the launcher's own cache (`ensureDolphinCovers`).
// Playtime: Dolphin's own `TimePlayed.ini` (`readTimePlayed`, the details view); "recently played": booked at launch time (the file
// has no timestamp).
// Header offsets, WBFS layout, cover regions: docs/dev/launchers/dolphin.md

const fs = require('fs');
const path = require('path');
const { pathHashId, cleanFilenameLabel, sortGamesByName } = require('./shared/game-id.js');
const { createCoverStore } = require('./shared/cover-cache.js');
const { appConfigRoot, appCacheRoot, appDataRoot, translateFlatpakDocPath } = require('../xdg.js');
const { iniEntries } = require('../emu-config/ini-text.js');
const { filterExistingDirs, walkFilesByExtension } = require('../dir-browse.js');
const { DISC_META_READERS, extractDiscMeta } = require('./dolphin-disc.js');

const DOLPHIN_FLATPAK_ID = 'org.DolphinEmu.dolphin-emu';
const DOLPHIN_APP_NAME = 'dolphin-emu';

function dolphinConfigRoot() {
    return appConfigRoot(DOLPHIN_FLATPAK_ID, DOLPHIN_APP_NAME); // native: ~/.config/dolphin-emu
}

function dolphinCacheRoot() {
    return appCacheRoot(DOLPHIN_FLATPAK_ID, DOLPHIN_APP_NAME); // native: ~/.cache/dolphin-emu
}

// The user data (`ScreenShots/`, `GC/`, `Wii/`, `StateSaves/`) — the flatpak keeps it under `data/`, not next to the config.
function dolphinDataRoot() {
    return appDataRoot(DOLPHIN_FLATPAK_ID, DOLPHIN_APP_NAME); // native: ~/.local/share/dolphin-emu
}

// Do not descend needlessly into a deep/broken folder structure.
const MAX_SCAN_DEPTH = 3;
// Formats readable from the header with full title+ID (`dolphin-disc.js`).
const PARSEABLE_EXTENSIONS = new Set(Object.keys(DISC_META_READERS));
// Other containers — only a file-name based title.
const OTHER_ROM_EXTENSIONS = new Set(['.wad']);

// The host-side translation of the document-portal bind mount seen INSIDE the sandbox (`/run/flatpak/doc/...`) lives in
// `lib/xdg.js`, re-exported here. Because of Dolphin's `host:ro` permission, `Dolphin.ini` on the machine ALREADY holds the
// host-side form — this translation is only a defensive fallback.

// The `ISOPath0`/`ISOPath1`/… lines + `RecursiveISOPaths` (bool, default `false`) of the `[General]` section of `Dolphin.ini`. An
// empty value is skipped (the real `ISOPath1 = ` line on the machine holds a single space).
function parseIsoPaths(iniText) {
    const dirs = [];
    let recursive = false;
    for (const [key, value] of iniEntries(iniText, 'General')) {
        if (/^ISOPath\d+$/.test(key) && value) dirs.push(translateFlatpakDocPath(value));
        if (key === 'RecursiveISOPaths') recursive = value.toLowerCase() === 'true';
    }
    return { dirs, recursive };
}

// The ROM search folders read from `Dolphin.ini` — only those that actually exist (a flatpak document-portal path may expire).
// Missing/broken ini -> empty list, never throws. The game folder's system folders (`extraDirs`, lib/emu-setup/rom-root.js) come
// separately (`extra`): they are ALWAYS walked recursively, whatever Dolphin's own `RecursiveISOPaths` says.
function readGameDirs(configRoot, extraDirs = []) {
    const extra = filterExistingDirs(Array.isArray(extraDirs) ? extraDirs : []);
    let iniText;
    try {
        iniText = fs.readFileSync(path.join(configRoot, 'Dolphin.ini'), 'utf8');
    } catch (err) {
        return { dirs: extra, recursive: false, extra };
    }
    const parsed = parseIsoPaths(iniText);
    const own = filterExistingDirs(parsed.dirs);
    return { dirs: filterExistingDirs([...own, ...extra]), recursive: parsed.recursive, extra: extra.filter((d) => !own.includes(d)) };
}

// Dolphin's own playtime bookkeeping, `TimePlayed.ini`: `[TimePlayed]` + `<Game ID> = 0x<16 hex digits>` lines, the value in
// MILLISECONDS (Dolphin's `TimePlayed.cpp`: `std::chrono::milliseconds` → `u64`, written as hex; decimal is accepted too, as Dolphin's
// own reader does). No timestamp — only the total. → Map<Game ID, ms>; a broken/zero line is skipped.
function parseTimePlayed(iniText) {
    /** @type {Map<string, number>} */
    const out = new Map();
    for (const [id, value] of iniEntries(iniText, 'TimePlayed')) {
        if (/\s/.test(id) || !/^(?:0x[0-9A-Fa-f]{1,16}|\d{1,16})$/.test(value)) continue;
        const ms = Number(value);
        if (Number.isSafeInteger(ms) && ms > 0) out.set(id, ms);
    }
    return out;
}

// `<configRoot>/TimePlayed.ini` → `parseTimePlayed`; missing/unreadable → an empty Map, never throws.
function readTimePlayed(configRoot) {
    try {
        return parseTimePlayed(fs.readFileSync(path.join(configRoot, 'TimePlayed.ini'), 'utf8'));
    } catch (err) {
        return new Map();
    }
}

// Stable id of a disc image: the Game ID if it can be extracted, otherwise a `p:`-prefixed substitute derived from the file path.
function dolphinGameId(gameId, filePath) {
    return gameId || pathHashId(filePath);
}

// The launch argument list (flatpak-shaped: `run <appid> …` — for native, `variantExecSpec` strips the prefix).
// `-b` (batch: no UI, exits when the game closes) + `-e <disc image>`; Dolphin's CLI has no `--fullscreen` flag, hence
// `-C Dolphin.Display.Fullscreen=True`.
// Verified live on the machines (docs/dev/launchers/dolphin.md).
function dolphinGameArgs(discPath) {
    return ['run', DOLPHIN_FLATPAK_ID, '-b', '-e', discPath, '-C', 'Dolphin.Display.Fullscreen=True'];
}

// The header-readable formats AND the file-name-only other formats together — walked by the shared `walkFilesByExtension` of
// `lib/dir-browse.js`.
const ALL_ROM_EXTENSIONS = new Set([...PARSEABLE_EXTENSIONS, ...OTHER_ROM_EXTENSIONS]);

// The installed (browsable) GC/Wii disc images — by walking the `ISOPath0..N` folders (recursively or flat per
// `RecursiveISOPaths`). Full Game ID + official title + cover for the header-readable formats; only a file-name based title for other
// formats (accepted limitation). `cacheRoot` comes from the caller (the worker scan gets the main process's variant root — the
// worker's own `lib/xdg.js` state does not know the added native/flatpak variant).
function findInstalledGames(configRoot, cacheRoot = dolphinCacheRoot(), extraDirs = []) {
    const { dirs, recursive, extra } = readGameDirs(configRoot, extraDirs);
    const files = [];
    for (const dir of dirs) {
        const deep = recursive || extra.includes(dir);
        files.push(...walkFilesByExtension(dir, ALL_ROM_EXTENSIONS, { maxDepth: MAX_SCAN_DEPTH, recursive: deep }));
    }

    const games = [];
    const seenIds = new Set();
    for (const file of files) {
        const base = path.basename(file);
        const ext = path.extname(base).toLowerCase();
        const meta = extractDiscMeta(file, ext);
        const gameId = meta ? meta.gameId : null;
        const name = (meta && meta.title) || cleanFilenameLabel(base); // no disc title: the file name

        const id = dolphinGameId(gameId, file);
        if (seenIds.has(id)) continue;
        seenIds.add(id);

        games.push({
            id,
            name,
            path: file,
            gameId: gameId || null,
            cover: gameId ? resolveDolphinCover(cacheRoot, gameId) : null,
        });
    }
    return sortGamesByName(games);
}

// --- Cover: Dolphin's own GameCovers cache FIRST, the launcher's own cache folder + GameTDB download SECOND ---

// The launcher's own (GameTDB-downloaded) covers: the shared cover store (lib/launchers/shared/cover-cache.js).
const covers = createCoverStore('dolphin', 'png');
const dolphinCoverPath = covers.path;

// Dolphin's OWN `cache/dolphin-emu/GameCovers/<GameID>.png` cache (if `Dolphin.ini` has `UseGameCovers = True` — the default on
// the machine — and Dolphin has opened its own list at least once).
function dolphinNativeCoverPath(cacheRoot, gameId) {
    return path.join(cacheRoot, 'GameCovers', `${gameId}.png`);
}

// Only returns a cover ALREADY on disk — Dolphin's own cache FIRST, then the launcher's own (GameTDB-downloaded) cache folder
// (self-healing — no network, never throws).
function resolveDolphinCover(cacheRoot, gameId) {
    if (!gameId) return null;
    try {
        const native = dolphinNativeCoverPath(cacheRoot, gameId);
        if (fs.existsSync(native)) return native;
    } catch (err) { /* continue with our own cache folder */ }
    return covers.resolve(gameId);
}

// Character 4 (index 3) of the Game ID is the region letter — the GameTDB `wii/cover/<region>/` folder name comes from it
// (best effort, verified live on the machine: P->EN, E->US, J->JA; `EN` is the fallback for rarer region letters). GameCube discs
// also live under the `wii/cover/` path on GameTDB (verified).
const GAMETDB_REGION_MAP = { E: 'US', P: 'EN', J: 'JA', K: 'KO', W: 'ZHTW', C: 'ZHCN' };
function gametdbRegion(gameId) {
    const letter = String(gameId || '')[3];
    return GAMETDB_REGION_MAP[letter] || 'EN';
}

const GAMETDB_COVER_BASE = 'https://art.gametdb.com/wii/cover';
function gametdbCoverUrl(gameId) {
    return `${GAMETDB_COVER_BASE}/${gametdbRegion(gameId)}/${encodeURIComponent(gameId)}.png`;
}

// The visible entries' missing covers from GameTDB, by `params.gameId` (`ensureDolphinCovers(entries, { download, log })`).
const ensureDolphinCovers = covers.downloader({ keyField: 'gameId', url: gametdbCoverUrl, label: 'Dolphin' });

// The platform of a Dolphin row (the Games panel filter): the Game ID's first character is its system — GameCube discs `G`, its demo /
// promo / utility discs `D` / `P` / `U`; everything else (`R` / `S` discs, channels, WiiWare) is Wii. No Game ID: a `.wad` is a Wii
// package, a homebrew `.dol` / `.elf` unknown.
function dolphinPlatform(row) {
    const id = row && typeof row.gameId === 'string' ? row.gameId : '';
    if (id) return /^[GDPU]/i.test(id) ? 'gc' : 'wii';
    return row && /\.wad$/i.test(String(row.path || '')) ? 'wii' : null;
}

module.exports = {
    DOLPHIN_FLATPAK_ID,
    dolphinPlatform,
    dolphinConfigRoot,
    dolphinCacheRoot,
    dolphinDataRoot,
    translateFlatpakDocPath,
    parseIsoPaths,
    readGameDirs,
    parseTimePlayed,
    readTimePlayed,
    dolphinGameId,
    dolphinGameArgs,
    findInstalledGames,
    dolphinCoverPath,
    dolphinNativeCoverPath,
    resolveDolphinCover,
    gametdbRegion,
    gametdbCoverUrl,
    ensureDolphinCovers,
};
