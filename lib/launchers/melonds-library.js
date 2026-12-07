// @ts-check
'use strict';

// melonDS (Nintendo DS/DSi emulator) installed-ROM discovery.
// melonDS has no browsable game list, so the launcher scans a ROM folder itself and launches the specific ROM via CLI. The
// folder set is the union of two sources (the parent folders of `LastROMFolder` + `RecentROM` in `melonDS.toml`, and the manual
// `melondsRomDirs` key); title + icon come from the ROM header (`melonds-rom-header.js`), zipped ROMs are read by the shared
// `shared/zip-reader.js`. The cover is decoded locally; "recently played" is booked at launch time (`RecentROM` has no timestamp).
// ⚠️ NEVER read a whole file during a scan (on NFS it froze the main process for minutes): positioned reads, growing prefix.
// Header offsets, zip handling, flags, the freeze story: docs/dev/launchers/melonds.md

const fs = require('fs');
const path = require('path');
const { pathHashId, cleanFilenameLabel, sortGamesByName } = require('./shared/game-id.js');
const { createCoverStore } = require('./shared/cover-cache.js');
const { appConfigRoot, translateFlatpakDocPath } = require('../xdg.js');
const dirBrowse = require('../dir-browse.js');
const { encodePng } = require('./shared/png-encode.js');
const { extractNdsMetaFromFile, extractNdsMetaFromZipEntry } = require('./melonds-rom-header.js');
const zipReader = require('./shared/zip-reader.js');
const { createFileMetaCache } = require('../scan/scan-meta-cache.js');

const MELONDS_FLATPAK_ID = 'net.kuribo64.melonDS';

function melondsConfigRoot() {
    return appConfigRoot(MELONDS_FLATPAK_ID, 'melonDS'); // native: ~/.config/melonDS
}

const MAX_SCAN_DEPTH = 3;
const ROM_EXTENSIONS = new Set(['.nds', '.dsi', '.srl']);
const ARCHIVE_EXTENSIONS = new Set(['.zip']);

// --- flatpak document-portal path translation — lives in `lib/xdg.js`, re-exported here. ---

// --- Minimal `melonDS.toml` reader — ONLY for the `LastROMFolder`/`RecentROM` keys, NOT a full TOML parser (for these keys
// the format is a single-line `key = "value"` / `key = ["...", ...]`). ---

function parseTomlString(text, key) {
    const re = new RegExp(`^${key}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'm');
    const m = re.exec(String(text == null ? '' : text));
    return m ? m[1].replace(/\\(.)/g, '$1') : null;
}

function parseTomlStringArray(text, key) {
    const re = new RegExp(`^${key}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm');
    const m = re.exec(String(text == null ? '' : text));
    if (!m) return [];
    const out = [];
    const itemRe = /"((?:[^"\\]|\\.)*)"/g;
    let im;
    while ((im = itemRe.exec(m[1]))) out.push(im[1].replace(/\\(.)/g, '$1'));
    return out;
}

function readTomlText(configRoot) {
    try {
        return fs.readFileSync(path.join(configRoot, 'melonDS.toml'), 'utf8');
    } catch (err) {
        return null;
    }
}

// A `RecentROM` entry is `<path>` OR `<archive>|<inner file name>` (melonDS writes a ROM opened from a zip like this).
function parseRecentEntry(raw) {
    const idx = raw.indexOf('|');
    if (idx < 0) return { path: raw, archiveEntry: null };
    return { path: raw.slice(0, idx), archiveEntry: raw.slice(idx + 1) };
}

// Auto-derived: the parent folder of `LastROMFolder` + every `RecentROM`. Dedup + existence filter is the shared
// `filterExistingDirs` of `lib/dir-browse.js`.
function readAutoGameDirs(configRoot) {
    const text = readTomlText(configRoot);
    if (text == null) return [];
    const raw = [];
    const lastFolder = parseTomlString(text, 'LastROMFolder');
    if (lastFolder) raw.push(translateFlatpakDocPath(lastFolder));
    for (const rawEntry of parseTomlStringArray(text, 'RecentROM')) {
        raw.push(path.dirname(translateFlatpakDocPath(parseRecentEntry(rawEntry).path)));
    }
    return dirBrowse.filterExistingDirs(raw);
}

// Union of the auto-derived folders + the (manual) `melondsRomDirs` config key, deduped, existing folders only.
function readGameDirs(configRoot, manualDirs = []) {
    const raw = [
        ...readAutoGameDirs(configRoot),
        ...(Array.isArray(manualDirs) ? manualDirs : []),
    ];
    return dirBrowse.filterExistingDirs(raw);
}

// Walks the ROM folders — plain `.nds`/`.dsi`/`.srl` files + `.zip` archives (EVERY ROM found in one becomes a separate
// entry, see `expandZipRoms`) — the shared `walkFilesByExtension` of `lib/dir-browse.js`.
const SCANNABLE_EXTENSIONS = new Set([...ROM_EXTENSIONS, ...ARCHIVE_EXTENSIONS]);

// --- Zip-archive ROMs — through the shared, POSITIONALLY reading lib/launchers/shared/zip-reader.js (see the production bug
// there: reading the whole zip froze the main process for minutes on NFS) ---

const isRomEntry = (e) => ROM_EXTENSIONS.has(path.extname(e.name).toLowerCase());

// The entries with an actual ROM extension from an (in-memory) zip buffer.
function listZipRomEntries(buf) {
    const eocd = zipReader.findEndOfCentralDirectory(buf);
    if (!eocd) return [];
    return zipReader.parseCentralDirectory(buf, eocd).filter(isRomEntry);
}

// The same from a file, positionally (only the END of the file + the Central Directory).
function listZipRomEntriesFromFile(zipPath) {
    return zipReader.listZipEntriesFromFile(zipPath).filter(isRomEntry);
}

function readZipRomFiles(zipPath) {
    let stat;
    try {
        stat = fs.statSync(zipPath);
    } catch (err) {
        return [];
    }
    if (stat.size > zipReader.MAX_ZIP_READ_BYTES) return [];
    return listZipRomEntriesFromFile(zipPath).map((e) => ({ zipPath, entryName: e.name, cdEntry: e }));
}

// Stable id: the gamecode if it can be extracted, otherwise a `p:`-prefixed substitute derived from the file path (+ inner zip name).
function melondsGameId(gamecode, filePath, archiveEntry) {
    return gamecode || pathHashId(filePath, archiveEntry);
}

// The launch argument list (flatpak-shaped: `run <appid> …` — for native, `variantExecSpec` strips the prefix). `--fullscreen` is
// melonDS's own flag; `-a <inner file name>` is only needed for a ROM opened from a zip archive (`archiveEntry` is `null` for a
// plain `.nds`/`.dsi`).
function melondsGameArgs(romPath, archiveEntry) {
    const args = ['run', MELONDS_FLATPAK_ID, '--fullscreen'];
    if (archiveEntry) args.push('-a', archiveEntry);
    args.push(romPath);
    return args;
}

// --- Cover: local icon decode -> PNG, no network ---

// The shared cover store (lib/launchers/shared/cover-cache.js): `melondsCoverPath` / `resolveMelondsCover` (on disk only).
const covers = createCoverStore('melonds', 'png');
const { path: melondsCoverPath, resolve: resolveMelondsCover } = covers;

// Writes the decoded icon into the launcher's own cache folder IF it is not there yet — synchronous, runs for EVERY scanned
// entry (no network overload risk that would justify deferring). No decoded icon → null.
/** @param {string | null} id @param {{ width: number, height: number, pixels: Buffer } | null | undefined} icon */
function ensureMelondsCover(id, icon) {
    return icon ? covers.local(id, () => encodePng(icon.width, icon.height, icon.pixels)) : null;
}

// --- The full installed-ROM list ---

// Persistent metadata cache keyed by file signature (mtime+size) (`lib/scan/scan-meta-cache.js`): an unchanged zip/ROM only costs
// one `fs.statSync`; persisted on the worker-scan path. Value: `{ games: object[] }` (zip) or `{ game: object }` (plain ROM), key
// prefixed with `z:`/`f:`. Measurements and background: docs/dev/launchers/melonds.md
const metaCache = createFileMetaCache('melonds', 1);

function statSafe(p) {
    try {
        return fs.statSync(p);
    } catch (err) {
        return null;
    }
}

function buildPlainGame(filePath) {
    const meta = extractNdsMetaFromFile(filePath);
    const gamecode = meta ? meta.header.gamecode : null;
    const name = (meta && meta.title) || (meta && meta.header.title) || cleanFilenameLabel(path.basename(filePath));
    const id = melondsGameId(gamecode, filePath, null);
    const cover = (meta && meta.icon) ? ensureMelondsCover(id, meta.icon) : resolveMelondsCover(id);
    return { id, name, path: filePath, archiveEntry: null, gamecode: gamecode || null, cover };
}

// A zip archive gives one entry per ROM found in it, launched with melonDS's `-a`/`--archive-file` switch.
function buildZipGames(zipPath) {
    const out = [];
    for (const z of readZipRomFiles(zipPath)) {
        const meta = extractNdsMetaFromZipEntry(z.zipPath, z.cdEntry);
        const gamecode = meta ? meta.header.gamecode : null;
        const name = (meta && meta.title) || (meta && meta.header.title) || cleanFilenameLabel(z.entryName);
        const id = melondsGameId(gamecode, zipPath, z.entryName);
        const cover = (meta && meta.icon) ? ensureMelondsCover(id, meta.icon) : resolveMelondsCover(id);
        out.push({ id, name, path: zipPath, archiveEntry: z.entryName, gamecode: gamecode || null, cover });
    }
    return out;
}

// The entry list of one file (plain ROM OR zip archive) using the module-level cache — added to `nextCache` on a hit too (the
// reused old entry), so `findInstalledGames` can swap the cache for it at the end of the call.
function scanFile(filePath, isZip) {
    const stat = statSafe(filePath);
    if (!stat) return [];
    const key = `${isZip ? 'z' : 'f'}:${filePath}`;
    const hit = metaCache.lookup(key, stat);
    const hitGames = hit ? (isZip ? hit.games : [hit.game]) : null;
    // Self-healing: a hit pointing to a deleted cover file is no good — extract it again.
    if (Array.isArray(hitGames) && hitGames.every((g) => g && (!g.cover || fs.existsSync(g.cover)))) {
        return hitGames;
    }
    if (isZip) {
        const games = buildZipGames(filePath);
        metaCache.store(key, stat, { games });
        return games;
    }
    const game = buildPlainGame(filePath);
    metaCache.store(key, stat, { game });
    return [game];
}

function findInstalledGames(configRoot, manualDirs = []) {
    const files = [];
    for (const dir of readGameDirs(configRoot, manualDirs)) {
        files.push(...dirBrowse.walkFilesByExtension(dir, SCANNABLE_EXTENSIONS, { maxDepth: MAX_SCAN_DEPTH }));
    }

    metaCache.begin();
    const games = [];
    const seenIds = new Set();
    for (const file of files) {
        const isZip = ARCHIVE_EXTENSIONS.has(path.extname(file).toLowerCase());
        const list = scanFile(file, isZip);
        for (const g of list) {
            if (seenIds.has(g.id)) continue;
            seenIds.add(g.id);
            games.push(g);
        }
    }
    metaCache.commit();

    return sortGamesByName(games);
}

module.exports = {
    MELONDS_FLATPAK_ID,
    melondsConfigRoot,
    translateFlatpakDocPath,
    parseTomlString,
    parseTomlStringArray,
    parseRecentEntry,
    readGameDirs,
    listZipRomEntries,
    listZipRomEntriesFromFile,
    melondsGameId,
    melondsGameArgs,
    findInstalledGames,
    melondsCoverPath,
    resolveMelondsCover,
    encodePng,
    ensureMelondsCover,
};
