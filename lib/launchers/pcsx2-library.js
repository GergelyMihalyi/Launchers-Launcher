// @ts-check
'use strict';

// PCSX2 (PS2 emulator) disc-image discovery, without crypto.
// A PS2 disc is plain ISO9660: a minimal parser (PVD → root → `SYSTEM.CNF`) gets the serial (e.g. `SCUS-97472`) with a few positioned
// reads, never the whole image — from an `.iso`, an `.mdf`/`.nrg` in any sector geometry, a `.cso`/`.zso` block by block and a `.cue`'s
// data file; the official title comes from PCSX2's own `GameIndex.yaml` (read live, with a regex). A `.chd` only gets a file-name based
// title.
// "Recently played": from `inis/playtime.dat`, at read time. The discs of one game in one folder ("(Disc N)" file names) are ONE row
// that launches the last played disc (lib/launchers/shared/multi-disc.js — PCSX2 reads no `.m3u`). Details: docs/dev/launchers/pcsx2.md

const fs = require('fs');
const path = require('path');
const os = require('os');
const { pathHashId, cleanFilenameLabel, sortGamesByName } = require('./shared/game-id.js');
const { createCoverStore } = require('./shared/cover-cache.js');
const { readRootFile } = require('./shared/iso9660.js');
const { withDiscImageReader } = require('./shared/disc-image-reader.js');
const { resolveCueDataFile } = require('./shared/cue-sheet.js');
const { appConfigRoot, flatpakAppFilesDirs } = require('../xdg.js');
const { lookupGameName, parseGameListDirs, parsePlaytime, normalizeSerial } = require('./shared/ps-game-db.js');
const { filterExistingDirs, walkFilesByExtension } = require('../dir-browse.js');
const { mergeMultiDisc, fileNameDiscSet } = require('./shared/multi-disc.js');

const PCSX2_FLATPAK_ID = 'net.pcsx2.PCSX2';

function pcsx2ConfigRoot() {
    return appConfigRoot(PCSX2_FLATPAK_ID, 'PCSX2'); // native: ~/.config/PCSX2
}

// Disc-image format → the image whose ISO9660 tree holds the serial (`null` = none: a file-name based row). The image reader
// (shared/disc-image-reader.js) finds the sector geometry / the CSO-ZSO blocks by itself; a `.cue` names its data file
// (shared/cue-sheet.js); a `.chd` is a hunk-compressed container with LZMA / FLAC codecs — not read (docs/dev/launchers/pcsx2.md).
const sameFile = (/** @type {string} */ file) => file;
/** @type {Record<string, (file: string) => string|null>} */
const SERIAL_IMAGE_OF = {
    '.iso': sameFile,
    '.mdf': sameFile,
    '.nrg': sameFile,
    '.cso': sameFile,
    '.zso': sameFile,
    '.cue': resolveCueDataFile,
    '.chd': () => null,
};
// Do not descend needlessly into a deep/broken folder structure.
const MAX_SCAN_DEPTH = 3;

// The `RecursivePaths =`/`Paths =` lines of the `[GameList]` section of `PCSX2.ini` — `parseGameListDirs` of
// `lib/launchers/shared/ps-game-db.js` (BYTE-IDENTICAL to DuckStation's `settings.ini`), re-exported here.

// The ROM search folders read from `PCSX2.ini` + the game folder's system folders (`extraDirs`, lib/emu-setup/rom-root.js) — only those
// that actually exist (a flatpak document-portal path may expire if PCSX2's permission is reset). Missing/broken ini -> the game
// folder alone. Dedup + existence filter is the shared `filterExistingDirs` of `lib/dir-browse.js`.
function readGameDirs(configRoot, extraDirs = []) {
    let iniText = '';
    try {
        iniText = fs.readFileSync(path.join(configRoot, 'inis', 'PCSX2.ini'), 'utf8');
    } catch (err) { /* never started */ }
    return filterExistingDirs([...parseGameListDirs(iniText), ...(Array.isArray(extraDirs) ? extraDirs : [])]);
}

// `BOOT2 = cdrom0:\SCUS_974.72;1` — the disc's serial in the PS2 boot config.
const BOOT2_RE = /BOOT2\s*=\s*cdrom0:\\?([A-Za-z0-9]{4})_(\d{3})\.(\d{2})/;

const MAX_SYSTEM_CNF_BYTES = 4096; // sanity limit

// The PVD/root-directory traversal core lives in `lib/launchers/shared/iso9660.js` (shared with PPSSPP/DuckStation), the image reader in
// `shared/disc-image-reader.js` (shared with DuckStation); here the `SYSTEM.CNF;1` content is matched against the `BOOT2` line. Not
// an ISO9660 image / broken-unknown structure → `null` (the caller falls back to a file-name based title), NEVER throws.
function extractSerialFromImage(imagePath) {
    const cnf = withDiscImageReader(imagePath, (reader) => readRootFile(reader, 'SYSTEM.CNF;1', MAX_SYSTEM_CNF_BYTES));
    const m = cnf ? BOOT2_RE.exec(cnf.toString('ascii')) : null;
    return m ? normalizeSerial(m[1], m[2], m[3]) : null;
}

// The `files/bin/resources/` folder of the flatpak install (`GameIndex.yaml` is read from here live) — both the user- AND
// system-level flatpak install roots are considered.
function pcsx2ResourcesDirs(homeDir = os.homedir()) {
    return [
        ...flatpakAppFilesDirs(PCSX2_FLATPAK_ID, homeDir).map((files) => path.join(files, 'bin', 'resources')),
        // Native install (distro package / manual) — ⚠️ not verified on the machine
        '/usr/share/PCSX2/resources', '/usr/lib/pcsx2/resources', '/opt/pcsx2/resources',
    ];
}

function findPcsx2ResourcesDir(homeDir) {
    for (const dir of pcsx2ResourcesDirs(homeDir)) {
        try {
            if (fs.statSync(path.join(dir, 'GameIndex.yaml')).isFile()) return dir;
        } catch (err) { /* try the next install root */ }
    }
    return null;
}

// `lookupGameName`, which searches `GameIndex.yaml`, lives in `lib/launchers/shared/ps-game-db.js` (BYTE-IDENTICAL schema to
// DuckStation's `gamedb.yaml`), re-exported here.

// One-off, process-lifetime read + cache of `GameIndex.yaml` (the file does not change until a PCSX2 update — no TTL cache
// needed, unlike the games-library queries).
let cachedGameIndexText = null;
function pcsx2GameIndexText(homeDir) {
    if (cachedGameIndexText !== null) return cachedGameIndexText;
    const dir = findPcsx2ResourcesDir(homeDir);
    try {
        cachedGameIndexText = dir ? fs.readFileSync(path.join(dir, 'GameIndex.yaml'), 'utf8') : '';
    } catch (err) {
        cachedGameIndexText = '';
    }
    return cachedGameIndexText;
}

// `inis/playtime.dat` — `parsePlaytime` of `lib/launchers/shared/ps-game-db.js` (BYTE-IDENTICAL to DuckStation's `playtime.dat`),
// re-exported here.
function readPlaytime(configRoot) {
    try {
        return parsePlaytime(fs.readFileSync(path.join(configRoot, 'inis', 'playtime.dat'), 'utf8'));
    } catch (err) {
        return new Map();
    }
}

// Stable id of a disc image: the serial if it can be extracted, otherwise a `p:`-prefixed substitute derived from the file path.
function pcsx2GameId(serial, filePath) {
    return serial || pathHashId(filePath);
}

// The launch argument list (flatpak-shaped: `run <appid> …` — for native, `variantExecSpec` strips the prefix).
// No `meta`: "recently played" comes from `playtime.dat`.
function pcsx2GameArgs(discPath) {
    return ['run', PCSX2_FLATPAK_ID, discPath];
}

// Every listed format — walked by the shared `walkFilesByExtension` of `lib/dir-browse.js`.
const ALL_DISC_EXTENSIONS = new Set(Object.keys(SERIAL_IMAGE_OF));

// The installed (browsable) PS2 disc images — by walking the `[GameList]` folders. Serial + official title + playtime where the image
// is readable; a file-name based title otherwise (`.chd`, a broken image — accepted limitation). `homeDir` is always `os.homedir()` on the real machine —
// only tests need to override it (temp `HOME` fixture), so it is defaulted here, not in the caller (the worker scan passes
// `configRoot` + the extra folders only, like for the other emulator modules).
function findInstalledGames(configRoot, homeDir = os.homedir(), extraDirs = []) {
    const dirs = readGameDirs(configRoot, extraDirs);
    const files = [];
    for (const dir of dirs) files.push(...walkFilesByExtension(dir, ALL_DISC_EXTENSIONS, { maxDepth: MAX_SCAN_DEPTH }));

    const yamlText = pcsx2GameIndexText(homeDir);
    const playtime = readPlaytime(configRoot);

    const games = [];
    const seenIds = new Set();
    for (const file of files) {
        const base = path.basename(file);
        const ext = path.extname(base).toLowerCase();
        const image = SERIAL_IMAGE_OF[ext](file);
        const serial = image ? extractSerialFromImage(image) : null;
        const officialName = serial ? lookupGameName(yamlText, serial) : null;
        const name = officialName || cleanFilenameLabel(base); // no serial / GameIndex match: the file name

        const id = pcsx2GameId(serial, file);
        if (seenIds.has(id)) continue;
        seenIds.add(id);

        const pt = serial ? playtime.get(serial) : null;
        games.push({
            id,
            name,
            path: file,
            serial: serial || null,
            cover: serial ? resolvePcsx2Cover(serial) : null,
            lastPlayedAt: pt ? pt.lastPlayedAt : null,
        });
    }
    const merged = mergeMultiDisc(games, { setOf: fileNameDiscSet });
    return sortGamesByName(merged);
}

// --- Cover (`xlenore/ps2-covers` GitHub repo): `pcsx2CoverPath` / `resolvePcsx2Cover` (on disk only) / `ensurePcsx2Covers` (the visible
// entries' missing covers, by `params.serial`) — the shared cover store (lib/launchers/shared/cover-cache.js) ---

const PS2_COVERS_BASE = 'https://raw.githubusercontent.com/xlenore/ps2-covers/main/covers/default';

/** @param {string} serial */
function ps2CoverUrl(serial) {
    return `${PS2_COVERS_BASE}/${encodeURIComponent(serial)}.jpg`;
}

const covers = createCoverStore('pcsx2', 'jpg');
const { path: pcsx2CoverPath, resolve: resolvePcsx2Cover } = covers;
const ensurePcsx2Covers = covers.downloader({ keyField: 'serial', url: ps2CoverUrl, label: 'PCSX2' });

module.exports = {
    PCSX2_FLATPAK_ID,
    pcsx2ConfigRoot,
    parseGameListDirs,
    readGameDirs,
    extractSerialFromImage,
    lookupGameName,
    parsePlaytime,
    readPlaytime,
    pcsx2GameId,
    pcsx2GameArgs,
    findInstalledGames,
    pcsx2CoverPath,
    resolvePcsx2Cover,
    ps2CoverUrl,
    ensurePcsx2Covers,
};
