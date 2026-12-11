// @ts-check
'use strict';

// DuckStation (PS1 emulator) disc-image discovery.
// Most disc images are raw CD images (`.bin`+`.cue`, 2352 bytes/sector), so the serial comes from a real ISO9660 traversal
// (PVD → root → `SYSTEM.CNF`, with 2048/2352 sector geometry; duckstation-disc.js) — a text search at the start of the disc is NOT
// enough, the `SYSTEM.CNF` content can be anywhere. The official title comes from DuckStation's `gamedb.yaml` (same schema as PCSX2's
// `GameIndex.yaml`); "recently played" from `<configRoot>/playtime.dat` (byte-identical format to PCSX2's `inis/playtime.dat`),
// at read time. A `.pbp` package (PSX2PSP / PS1 Classics) carries the serial in its embedded PARAM.SFO (`DISC_ID`); a `.chd` only
// yields a file-name based title (accepted limitation). A multi-disc game is ONE row: an `.m3u` playlist, or the discs of one set
// (`discsets.yaml`, else the "(Disc N)" file names) in one folder — lib/launchers/shared/multi-disc.js. Details: docs/dev/launchers/duckstation.md

const fs = require('fs');
const { readParsedSync } = require('../fs-read.js');
const path = require('path');
const os = require('os');
const { pathHashId, cleanFilenameLabel, sortGamesByName } = require('./shared/game-id.js');
const { createCoverStore } = require('./shared/cover-cache.js');
const { extractSerialFromDisc, extractPbpSerial } = require('./duckstation-disc.js');
const { resolveCueDataFile } = require('./shared/cue-sheet.js');
const { fetchLibretroThumbnail } = require('./shared/libretro-thumbs.js');
const { appConfigRoot } = require('../xdg.js');
const { lookupGameEntry, parseGameListDirs, parsePlaytime } = require('./shared/ps-game-db.js');
const { filterExistingDirs, walkFilesByExtension } = require('../dir-browse.js');
const { createFileMetaCache, statSig } = require('../scan/scan-meta-cache.js');
const { parseM3u, mergeMultiDisc, fileNameDiscSet } = require('./shared/multi-disc.js');
const { discSetOf } = require('./duckstation-discsets.js');
const { createDuckstationResources } = require('./duckstation-resources.js');

const DUCKSTATION_FLATPAK_ID = 'org.duckstation.DuckStation';

function duckstationConfigRoot() {
    // Natively DuckStation writes everything into its data folder (`~/.local/share/duckstation`) — the flatpak build puts
    // the same under `config/duckstation` (⚠️ the native path is not verified on the machine).
    return appConfigRoot(DUCKSTATION_FLATPAK_ID, 'duckstation', {
        native: (home) => path.join(home, '.local', 'share', 'duckstation'),
    });
}

// `.cue` is primary (the content search runs on the referenced bin/img, see below); the rest are standalone (cue-less)
// disc image/package formats with a best-effort content scan — `.chd` is compressed, typically no match there (only a
// file-name based title, as with PCSX2's non-ISO formats). DELIBERATELY no bare `.bin`/`.img` in the whitelist — every
// `.bin` lives next to a `.cue` and the scan reaches it through the `.cue` (avoids "1 folder = 2 rows for the same game").
const CUE_EXTENSION = '.cue';
const SOLO_DISC_EXTENSIONS = new Set(['.chd', '.pbp', '.iso', '.img']);
// A multi-disc playlist (one disc path per line) — DuckStation reads it, its "Change Disc" then lists the playlist's discs.
const M3U_EXTENSION = '.m3u';
const MAX_M3U_BYTES = 64 * 1024;
// Do not descend needlessly into a deep/broken folder structure.
const MAX_SCAN_DEPTH = 3;

// The `RecursivePaths =`/`Paths =` lines of the `[GameList]` section of `settings.ini` — `parseGameListDirs` of
// `lib/launchers/shared/ps-game-db.js` (BYTE-IDENTICAL to PCSX2's `PCSX2.ini`).

// ROM folders: the `[GameList]` lines of `settings.ini` + the game folder's system folders (`extraDirs`, lib/emu-setup/rom-root.js) —
// existing folders only. The flatpak gets no `host` permission, but `settings.ini` already holds the HOST-side portal path
// (`/run/user/<uid>/doc/…`), so it is readable without translation. No `settings.ini` yet → the game folder alone.
function readGameDirs(configRoot, extraDirs = []) {
    let iniText = '';
    try {
        iniText = fs.readFileSync(path.join(configRoot, 'settings.ini'), 'utf8');
    } catch (err) { /* never started — the game folder may still hold games */ }
    return filterExistingDirs([...parseGameListDirs(iniText), ...(Array.isArray(extraDirs) ? extraDirs : [])]);
}

// DuckStation's own resources folder of the found install (`gamedb.yaml` — the official titles, `discsets.yaml` — the multi-disc sets),
// read live and cached per location: ./duckstation-resources.js. `lookupGameName`/`lookupGameEntry`, which search `gamedb.yaml`, live in
// `lib/launchers/shared/ps-game-db.js` (BYTE-IDENTICAL schema to PCSX2's `GameIndex.yaml`).
const resources = createDuckstationResources(DUCKSTATION_FLATPAK_ID);
const { dirs: duckstationResourcesDirs, gameDbFile: duckstationGameDbFile, discSerials: duckstationDiscSerials } = resources;

// DuckStation is set up (its config folder exists) but its `gamedb.yaml` is in none of the known places → the names fall back to the
// file names and the covers mostly miss; main logs it once at startup (the scan runs in a worker, without a logger).
function duckstationGameDbMissing(homeDir = os.homedir(), configRoot = duckstationConfigRoot()) {
    return !!configRoot && fs.existsSync(configRoot) && !resources.findDir(homeDir);
}

// `playtime.dat` — in the config root (NOT under `inis/` as with PCSX2), `parsePlaytime` of `lib/launchers/shared/ps-game-db.js`
// (BYTE-IDENTICAL to PCSX2's `inis/playtime.dat`).
function readPlaytime(configRoot) {
    return readParsedSync(path.join(configRoot, 'playtime.dat'), (buf) => parsePlaytime(buf.toString('utf8')), () => new Map());
}

// Stable id of a disc image: the serial if it can be extracted, otherwise a `p:`-prefixed substitute derived from the file path.
function duckstationGameId(serial, filePath) {
    return serial || pathHashId(filePath);
}

// The launch argument list (flatpak-shaped: `run <appid> …` — for native, `variantExecSpec` strips the prefix).
// `-fullscreen` and `--` are DuckStation's own CLI; `discPath` is a `.cue` or a standalone `.chd`/`.pbp`/`.iso`/`.img`.
// ⚠️ `-batch` IS REQUIRED: without it the process does not exit after the game closes (DuckStation switches to its own main
// menu), and the launcher never gets control back. (Unlike RPCS3's `--no-gui`, which suppressed Big Picture Mode.)
// No `meta` — "recently played" comes from `playtime.dat`. Background: docs/dev/launchers/duckstation.md
function duckstationGameArgs(discPath) {
    return ['run', DUCKSTATION_FLATPAK_ID, '-fullscreen', '-batch', '--', discPath];
}

// `.cue` + the file-name-only standalone formats together (+ the playlists) — walked by the shared `walkFilesByExtension` of `lib/dir-browse.js`.
const ALL_DISC_EXTENSIONS = new Set([CUE_EXTENSION, ...SOLO_DISC_EXTENSIONS]);
const WALKED_EXTENSIONS = new Set([...ALL_DISC_EXTENSIONS, M3U_EXTENSION]);

// The discs of an `.m3u` (absolute paths) — a missing / oversized / unreadable playlist has none.
function readM3u(file) {
    try {
        if (fs.statSync(file).size > MAX_M3U_BYTES) return [];
        return parseM3u(fs.readFileSync(file, 'utf8'), file);
    } catch (err) {
        return [];
    }
}

// Per-file metadata cache (`lib/scan/scan-meta-cache.js`), the serial keyed by the disc image's `mtime+size`; persisted on
// the worker-scan path. Value: `{ serial, title }` (`title`: a `.pbp`'s own name, else null). Version 3: more sector geometries are
// read since (an older `null` must not stick).
const metaCache = createFileMetaCache('duckstation', 3);

function findInstalledGames(configRoot, homeDir = os.homedir(), extraDirs = []) {
    const dirs = readGameDirs(configRoot, extraDirs);
    const files = [];
    for (const dir of dirs) files.push(...walkFilesByExtension(dir, WALKED_EXTENSIONS, { maxDepth: MAX_SCAN_DEPTH }));
    const isPlaylist = (f) => path.extname(f).toLowerCase() === M3U_EXTENSION;
    const playlists = files.filter(isPlaylist).map((f) => ({ path: f, discs: readM3u(f) }));
    // a playlist's discs are scanned even outside the walk (a hidden / deeper subfolder) — only the formats the scan reads
    const discFiles = [...new Set([
        ...files.filter((f) => !isPlaylist(f)),
        ...playlists.flatMap((pl) => pl.discs.filter((f) => ALL_DISC_EXTENSIONS.has(path.extname(f).toLowerCase()) && fs.existsSync(f))),
    ])];

    const yamlText = resources.gameDbText(homeDir);
    const playtime = readPlaytime(configRoot);
    const discSets = resources.discSets(homeDir);

    const games = [];
    const seenIds = new Set();
    metaCache.begin();
    for (const file of discFiles) {
        const game = scanDisc(file, yamlText, playtime);
        if (seenIds.has(game.id)) continue;
        seenIds.add(game.id);
        games.push(game);
    }
    metaCache.commit();
    const merged = mergeMultiDisc(games, {
        playlists,
        setOf: (g) => discSetOf(discSets, g.serial) || fileNameDiscSet(g),
        playlistRow: (m3u) => ({ id: duckstationGameId(null, m3u), name: cleanFilenameLabel(path.basename(m3u)), path: m3u, serial: null, cover: null, lastPlayedAt: null }),
    });
    return sortGamesByName(merged);
}

// One disc image → its row (serial, official title, cover, last played). The expensive ISO9660 traversal / PBP header read only runs for a
// changed disc image (`metaCache`, begun / committed by the caller).
function scanDisc(file, yamlText, playtime) {
    const ext = path.extname(file).toLowerCase();
    const scanTarget = ext === CUE_EXTENSION ? resolveCueDataFile(file) : file;
    let serial = null;
    let pbpTitle = null;
    if (scanTarget) {
        const key = `${file}|${scanTarget}`;
        const stat = statSig(scanTarget);
        const hit = metaCache.lookup(key, stat);
        if (hit) {
            serial = hit.serial;
            pbpTitle = hit.title || null;
        } else {
            const found = ext === '.pbp' ? extractPbpSerial(scanTarget) : { serial: extractSerialFromDisc(scanTarget), title: null };
            serial = found.serial;
            pbpTitle = found.title;
            metaCache.store(key, stat, found);
        }
    }
    const entry = serial ? lookupGameEntry(yamlText, serial) : null;
    const pt = serial ? playtime.get(serial) : null;
    return {
        id: duckstationGameId(serial, file),
        name: (entry && entry.name) || pbpTitle || cleanFilenameLabel(path.basename(file)), // no serial / gamedb match: the file name
        path: file,
        serial: serial || null,
        // the cover servers' name of the game (the gamedb's region-tagged `saveName`); the display `name` has no region
        ...(entry && entry.saveName ? { coverName: entry.saveName } : {}),
        cover: serial ? resolveDuckstationCover(serial) : null,
        lastPlayedAt: pt ? pt.lastPlayedAt : null,
    };
}

// --- Cover: the libretro thumbnail server (or its GitHub mirror) of RetroArch's "Sony - PlayStation" system
// (lib/launchers/shared/libretro-thumbs.js) — by the gamedb's `saveName` (the Redump name WITH the region, as the thumbnails are named;
// the region-less `name` mostly misses), else the display name. ---

const DUCKSTATION_THUMB_SYSTEM = 'Sony - PlayStation';

// serial → `coverName` of a scanned game list — for the entries that carry no `coverName` themselves (recent / favorite entries).
/** @returns {Map<string, string>} */
function coverNamesBySerial(games) {
    const out = new Map();
    for (const g of Array.isArray(games) ? games : []) if (g && g.serial && g.coverName) out.set(g.serial, g.coverName);
    return out;
}

// The shared cover store (lib/launchers/shared/cover-cache.js): `resolveDuckstationCover` (on disk only) /
// `ensureDuckstationCovers(entries, { download, coverNames, log })` — the visible entries' missing covers by `params.serial`, searched by
// the entry's `coverName`, else `coverNames` (serial → name, from the scan), else its `name`.
const covers = createCoverStore('duckstation', 'png');
const { resolve: resolveDuckstationCover } = covers;
const ensureDuckstationCovers = covers.downloader({
    keyField: 'serial', label: 'DuckStation', needsName: true,
    fetch: (e, dest, { download, coverNames }) => fetchLibretroThumbnail({
        download, system: DUCKSTATION_THUMB_SYSTEM, dest,
        label: e.coverName || (coverNames && coverNames.get(e.params.serial)) || e.name,
    }),
});

module.exports = {
    DUCKSTATION_FLATPAK_ID,
    duckstationConfigRoot,
    readGameDirs,
    duckstationResourcesDirs,
    duckstationGameDbMissing,
    duckstationGameDbFile,
    duckstationDiscSerials,
    readPlaytime,
    duckstationGameId,
    duckstationGameArgs,
    findInstalledGames,
    resolveDuckstationCover,
    coverNamesBySerial,
    ensureDuckstationCovers,
};
