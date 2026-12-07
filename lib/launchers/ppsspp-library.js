// @ts-check
'use strict';

// PPSSPP (PSP emulator) installed-game discovery.
// The flatpak requests `filesystems=host:ro`, so the non-sandboxed launcher can read any host path. ROM folder union: the
// `[PinnedPaths]` + the PARENT folders of the `[Recent]` entries (document-portal paths translated with `translateFlatpakDocPath`)
// + the homebrew folder `PSP/GAME/` of the emulated Memory Stick. Title/cover from the PS3/PSP/Vita `PARAM.SFO` + `ICON0.PNG`
// (`shared/param-sfo.js`), from three formats: `.pbp` (embedded), `.iso` (ISO9660 `PSP_GAME/`), `.cso` (compressed ISO,
// `shared/cso-reader.js`) — ISO and CSO behind the shared `reader(offset, length)` of `shared/disc-image-reader.js`. Recent: from the `[PlayTime]` section, at
// read time. Format details: docs/dev/launchers/ppsspp.md

const fs = require('fs');
const path = require('path');
const { pathHashId, cleanFilenameLabel, sortGamesByName } = require('./shared/game-id.js');
const { createCoverStore } = require('./shared/cover-cache.js');
const {
    SECTOR_SIZE, MAX_DIR_SIZE, findDirEntry, readRootDirectory,
} = require('./shared/iso9660.js');
const { withDiscImageReader } = require('./shared/disc-image-reader.js');
const { appConfigRoot, translateFlatpakDocPath } = require('../xdg.js');
const { iniEntries } = require('../emu-config/ini-text.js');
const { walkFilesByExtension, filterExistingDirs } = require('../dir-browse.js');
const { createFileMetaCache, statSig } = require('../scan/scan-meta-cache.js');

const PPSSPP_FLATPAK_ID = 'org.ppsspp.PPSSPP';

function ppssppConfigRoot() {
    return appConfigRoot(PPSSPP_FLATPAK_ID, 'ppsspp'); // native: ~/.config/ppsspp
}

function ppssppIniPath(configRoot) {
    return path.join(configRoot, 'PSP', 'SYSTEM', 'ppsspp.ini');
}

function readIniText(configRoot) {
    try {
        return fs.readFileSync(ppssppIniPath(configRoot), 'utf8');
    } catch (err) {
        return null;
    }
}

// The non-empty values of the numbered `<prefix>0`, `<prefix>1`, … keys of a `[Section]`, in file order.
function numberedValues(iniText, section, prefix) {
    const re = new RegExp(`^${prefix}\\d+$`);
    return iniEntries(iniText, section).filter(([k, v]) => re.test(k) && v).map(([, v]) => v);
}

// `[PinnedPaths]` `Path0 = ...`, `Path1 = ...` — the ROM folders pinned by the user in PPSSPP.
function parsePinnedPaths(iniText) {
    return numberedValues(iniText, 'PinnedPaths', 'Path');
}

// `[Recent]` `FileName0 = ...`, `FileName1 = ...` — PPSSPP's own "recently opened files" list. A gotcha verified in production:
// an item opened via the file chooser gets a `/run/flatpak/doc/<token>/...` document-portal path here (`translateFlatpakDocPath`
// makes it host-visible) — REGARDLESS, this is the best practical hint of WHERE the user's actual ROM collection is if no folder
// was ever pinned in PPSSPP (hence `readGameDirs` also includes the parent folders).
function parseRecentFiles(iniText) {
    return numberedValues(iniText, 'Recent', 'FileName');
}

// The translation of a document-portal path seen INSIDE the flatpak sandbox lives in `lib/xdg.js`, re-exported here. Verified in
// production: the WHOLE content (dozens of ROMs) of the folder behind a `[Recent]` entry is readable via the translated path, even
// though the entry came from opening a single file (the GTK file chooser's portal integration grants the whole folder).

// `[PlayTime]` `<DISC_ID> = <seconds>,<last played, unix s>`.
function parsePlayTime(iniText) {
    const map = new Map();
    for (const [discId, value] of iniEntries(iniText, 'PlayTime')) {
        const m = /^(\d+)\s*,\s*(\d+)$/.exec(value);
        if (!/^[A-Za-z0-9]{4,16}$/.test(discId) || !m) continue;
        const [, secondsStr, tsStr] = m;
        const seconds = Number(secondsStr);
        const ts = Number(tsStr);
        if (!Number.isFinite(seconds) || !Number.isFinite(ts)) continue;
        map.set(discId, { seconds, lastPlayedAt: ts * 1000 });
    }
    return map;
}

// Three sources: the pinned folders (`[PinnedPaths]`), the parent folders of the `[Recent]` files (in practice the best hint of
// where the ROM collection is) — both through `translateFlatpakDocPath` — and the game folder's system folders (`extraDirs`,
// lib/emu-setup/rom-root.js); only existing folders remain.
function readGameDirs(configRoot, extraDirs = []) {
    const iniText = readIniText(configRoot) || '';
    const raw = [
        ...parsePinnedPaths(iniText).map((d) => translateFlatpakDocPath(d)),
        ...parseRecentFiles(iniText).map((f) => path.dirname(translateFlatpakDocPath(f))),
        ...(Array.isArray(extraDirs) ? extraDirs : []),
    ];
    return filterExistingDirs(raw);
}

function readPlaytime(configRoot) {
    const iniText = readIniText(configRoot);
    return iniText == null ? new Map() : parsePlayTime(iniText);
}

// --- PARAM.SFO — lives in `lib/launchers/shared/param-sfo.js` (shared with `lib/launchers/rpcs3-library.js`); only re-exported
// here (`test/launchers/ppsspp-library.test.js` imports it from this module) ---

const { parseParamSfo } = require('./shared/param-sfo.js');

// --- `.pbp` — PARAM.SFO/ICON0.PNG embedded directly: `lib/launchers/shared/pbp-reader.js` (shared with DuckStation's PS1 packages),
// re-exported here ---

const { extractPbpMeta, MAX_SFO_SIZE, MAX_ICON_SIZE } = require('./shared/pbp-reader.js');

/** @typedef {import('./shared/pbp-reader.js').DiscMeta} DiscMeta */

// --- `.iso` / `.cso` — ISO9660 traversal behind a shared byte-range reader; the PVD/root-directory core comes from
// `lib/launchers/shared/iso9660.js` (shared with PCSX2/DuckStation) ---

// PVD (sector 16) -> root-directory extent -> `PSP_GAME` subfolder -> `PARAM.SFO`/`ICON0.PNG` entry. `reader(offset, length)` is
// an abstract "read this byte range" function — plain `fs.readSync` for `.iso`, block decoding for `.cso` (see below). Broken/
// unknown structure → `null`, NEVER throws.
function findIsoSfoAndIcon(reader) {
    const rootDir = readRootDirectory(reader);
    if (!rootDir) return null;

    const pspGame = findDirEntry(rootDir, 'PSP_GAME');
    if (!pspGame || !pspGame.isDir || !pspGame.size || pspGame.size > MAX_DIR_SIZE) return null;

    const gameDir = reader(pspGame.lba * SECTOR_SIZE, pspGame.size);
    if (!gameDir) return null;

    const sfoEntry = findDirEntry(gameDir, 'PARAM.SFO');
    const iconEntry = findDirEntry(gameDir, 'ICON0.PNG');

    let sfo = null;
    let icon = null;
    if (sfoEntry && sfoEntry.size && sfoEntry.size <= MAX_SFO_SIZE) {
        sfo = reader(sfoEntry.lba * SECTOR_SIZE, sfoEntry.size);
    }
    if (iconEntry && iconEntry.size && iconEntry.size <= MAX_ICON_SIZE) {
        icon = reader(iconEntry.lba * SECTOR_SIZE, iconEntry.size);
    }
    return { sfo, icon };
}

// The image is opened by the shared `withDiscImageReader` (shared/disc-image-reader.js): an `.iso` as plain 2048-byte sectors, a `.cso`
// (CISO v0–v2) block by block through shared/cso-reader.js — told apart by the magic, not the extension.
/**
 * @param {string} filePath
 * @returns {DiscMeta|null}
 */
function extractIsoMeta(filePath) {
    const found = withDiscImageReader(filePath, findIsoSfoAndIcon);
    if (!found) return null;
    return { sfo: found.sfo ? parseParamSfo(found.sfo) : {}, icon: found.icon || null };
}

/**
 * Dispatch by file format. Unknown extension → `null`.
 * @param {string} filePath
 * @returns {DiscMeta|null}
 */
function extractDiscMeta(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.pbp') return extractPbpMeta(filePath);
    if (ext === '.iso' || ext === '.cso') return extractIsoMeta(filePath);
    return null;
}

// --- Walking the game folders (pinned folders + the built-in PSP/GAME) ---

const ROM_EXTENSIONS = new Set(['.iso', '.cso', '.pbp']);
const MAX_SCAN_DEPTH = 3;

// Stable id: the `DISC_ID` if it can be extracted, otherwise a `p:`-prefixed substitute derived from the file path (`.pbp`, which
// has no UMD disc serial, always takes this branch).
function ppssppGameId(discId, filePath) {
    return discId || pathHashId(filePath);
}

// The launch argument list (flatpak-shaped: `run <appid> …` — for native, `variantExecSpec` strips the prefix). `--fullscreen` +
// the absolute path of the disc image/package (.iso/.cso/.pbp) as a positional argument; no `meta` ("recently played" comes from
// the `[PlayTime]` section).
function ppssppGameArgs(discPath) {
    return ['run', PPSSPP_FLATPAK_ID, '--fullscreen', discPath];
}

// --- Cover: local extraction, no network — the disc's ICON0.PNG (read together with `PARAM.SFO`), in the shared cover store ---

const covers = createCoverStore('ppsspp', 'png');
const { path: ppssppCoverPath, resolve: resolvePpssppCover } = covers;
/** @param {string | null} id @param {Buffer | null | undefined} iconBuf */
const ensurePpssppCover = (id, iconBuf) => covers.local(id, () => iconBuf);

// --- The full installed-game list ---

// Per-file metadata cache (`lib/scan/scan-meta-cache.js`): an unchanged ROM only costs a `stat` — cold, decoding 52 `.cso`/`.iso`
// took 4 s. Persisted on the worker-scan path. Value: `{ discId, title, hadIcon }`.
const metaCache = createFileMetaCache('ppsspp', 1);

function findInstalledGames(configRoot, extraDirs = []) {
    const files = [];
    for (const dir of readGameDirs(configRoot, extraDirs)) files.push(...walkFilesByExtension(dir, ROM_EXTENSIONS, { maxDepth: MAX_SCAN_DEPTH }));
    files.push(...walkFilesByExtension(path.join(configRoot, 'PSP', 'GAME'), ROM_EXTENSIONS, { maxDepth: MAX_SCAN_DEPTH }));

    const playtime = readPlaytime(configRoot);
    const games = [];
    const seenPaths = new Set();
    const seenIds = new Set();
    metaCache.begin();
    for (const file of files) {
        if (seenPaths.has(file)) continue;
        seenPaths.add(file);

        // The expensive part (`.cso` decoding / ISO9660 / PBP header) only runs for a changed file — see `metaCache` above. For a deleted
        // cover file a hit is not enough (the icon bytes are not in the cache), extract again.
        const stat = statSig(file);
        /** @type {{ discId: string|null, title: string|null, hadIcon: boolean } | undefined} */
        let info = metaCache.lookup(file, stat);
        if (info && info.hadIcon && !resolvePpssppCover(ppssppGameId(info.discId, file))) info = undefined;
        let icon = null;
        if (!info) {
            const meta = extractDiscMeta(file);
            const sfo = (meta && meta.sfo) || {};
            info = {
                discId: (typeof sfo.DISC_ID === 'string' && sfo.DISC_ID.trim()) ? sfo.DISC_ID.trim() : null,
                title: (typeof sfo.TITLE === 'string' && sfo.TITLE.trim()) ? sfo.TITLE.trim() : null,
                hadIcon: !!(meta && meta.icon),
            };
            icon = meta && meta.icon;
            metaCache.store(file, stat, info);
        }
        const { discId, title } = info;
        const name = title || cleanFilenameLabel(path.basename(file)); // no `TITLE` in PARAM.SFO: the file name

        const id = ppssppGameId(discId, file);
        if (seenIds.has(id)) continue;
        seenIds.add(id);

        const cover = icon ? ensurePpssppCover(id, icon) : resolvePpssppCover(id);
        const pt = discId ? playtime.get(discId) : null;
        games.push({
            id,
            name,
            path: file,
            discId: discId || null,
            cover,
            lastPlayedAt: pt ? pt.lastPlayedAt : null,
        });
    }
    metaCache.commit();
    return sortGamesByName(games);
}

module.exports = {
    PPSSPP_FLATPAK_ID,
    ppssppConfigRoot,
    parsePinnedPaths,
    parseRecentFiles,
    translateFlatpakDocPath,
    parsePlayTime,
    readPlaytime,
    readGameDirs,
    parseParamSfo,
    extractPbpMeta,
    findDirEntry,
    findIsoSfoAndIcon,
    extractDiscMeta,
    ppssppGameId,
    ppssppGameArgs,
    findInstalledGames,
    ppssppCoverPath,
    resolvePpssppCover,
    ensurePpssppCover,
};
