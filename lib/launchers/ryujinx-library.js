// @ts-check
'use strict';

// Ryujinx (Ryubing fork) Switch ROM discovery, WITHOUT decoding ROMs (NSP/XCI are encrypted; the "zero crypto" principle).
// ROMs come from the `game_dirs`/`autoload_dirs` folders of `Config.json`; the title ID from the file name, a scene NFO, the NSP's file
// table or Ryujinx's own title list (`ryujinx-title-id.js`); the name from the NFO, else Ryujinx's own title, else the cleaned file name.
// Update/DLC files are skipped by a name-pattern filter (`isLikelyUpdateOrDlc`). Cover: downloaded into the launcher's own cache from `api.nlib.cc`,
// lazily, only for visible entries. Playtime + last played: Ryujinx's own per-game `games/<title id>/gui/metadata.json` (the details view,
// and merged into "recently played" next to the launch-time list). Details (and the CLI flag gotcha): docs/dev/launchers/ryujinx.md

const fs = require('fs');
const path = require('path');
const { pathHashId, sortGamesByName } = require('./shared/game-id.js');
const { createCoverStore } = require('./shared/cover-cache.js');
const { appConfigRoot } = require('../xdg.js');
const { filterExistingDirs, walkFilesByExtension } = require('../dir-browse.js');
const { readJsonSync } = require('../fs-read.js');
const { recentFromScannedGames, MAX_RECENT } = require('../recent/recent-games.js');
const { matchKnownTitle, findRomTitleId } = require('./ryujinx-title-id.js');

const RYUJINX_FLATPAK_ID = 'io.github.ryubing.Ryujinx';

function ryujinxConfigRoot() {
    return appConfigRoot(RYUJINX_FLATPAK_ID, 'Ryujinx'); // native: ~/.config/Ryujinx
}

// Extensions of browsable/runnable Switch content — `nca`/`nso` are deliberately left out (system/code files, not standalone
// launchable "games").
const ROM_EXTENSIONS = new Set(['.nsp', '.xci', '.nsz', '.xcz']);
// Do not descend needlessly into a deep/broken folder structure (e.g. a circular symlink chain).
const MAX_SCAN_DEPTH = 3;

// The `game_dirs` (primary) + `autoload_dirs` (additional) fields of `Config.json` + the game folder's system folders (`extraDirs`,
// lib/emu-setup/rom-root.js) — only folders that actually exist (a flatpak document-portal path may expire if Ryujinx's permission is
// reset). Missing/broken Config.json -> the game folder alone, never throws.
function readGameDirs(configRoot, extraDirs = []) {
    const cfg = readJsonSync(path.join(configRoot, 'Config.json')) || {}; // never started → {}
    const raw = [
        ...(Array.isArray(cfg.game_dirs) ? cfg.game_dirs : []),
        ...(Array.isArray(cfg.autoload_dirs) ? cfg.autoload_dirs : []),
        ...(Array.isArray(extraDirs) ? extraDirs : []),
    ];
    return filterExistingDirs(raw);
}

// Update/DLC-like file/folder name — heuristic (name pattern only, not ROM content). DELIBERATELY a SUBSTRING match (no `\b` word
// boundary) — e.g. for "mariokart8deluxeupd17.nsp" (a user dump without separators) a `\bupd\b` would NOT match.
const UPDATE_DLC_PATTERN = /update|dlc|patch|upd/i;
function isLikelyUpdateOrDlc(name) {
    return UPDATE_DLC_PATTERN.test(String(name == null ? '' : name));
}

// File-name cleanup fallback (no NFO / Ryujinx title): strips extension/title-id brackets/version tags, `_`/`.` -> space, and the
// "<Title> NSW-GROUP" / "<Title>-GROUP" scene tag at the end. Not meant to be perfect.
function ryujinxGameLabel(rawName) {
    let s = String(rawName == null ? '' : rawName).replace(/\.[^./\\]+$/, '');
    s = s.replace(/\[[0-9A-Fa-f]{16}\]/g, '');
    s = s.replace(/\[v\d+\]/gi, '');
    s = s.replace(/\[UPD\]/gi, '');
    s = s.replace(/[_.]+/g, ' ');
    s = s.replace(/\s*(?:NSW-|-)[A-Za-z0-9]{2,}\s*$/i, '');
    s = s.replace(/\s{2,}/g, ' ').trim();
    return s || String(rawName == null ? '' : rawName).trim();
}

// Stable id of a ROM: the title ID if it can be extracted, otherwise a `p:`-prefixed substitute derived from the file path (NOT a
// real title ID — the cover download/pin key uses it uniformly, both `findInstalledGames()` AND the `launch-ryujinx-game` IPC — so
// the latter needs no separate `id` field in the payload, `path`+`titleId` is enough).
function ryujinxGameId(titleId, filePath) {
    return titleId || pathHashId(filePath);
}

// The launch argument list (flatpak-shaped: `run <appid> …` — for native, `variantExecSpec` strips the prefix).
// `path` is the chosen ROM's absolute path. ⚠️ NEVER call the Ryujinx CLI with an unknown flag (`--help`): it starts the GUI.
function ryujinxGameArgs(romPath) {
    return ['run', RYUJINX_FLATPAK_ID, romPath];
}

// The installed (browsable) Switch games — by walking `game_dirs`/`autoload_dirs` (the shared `walkFilesByExtension` of
// `lib/dir-browse.js`). `id` = the title ID if it can be found (`findRomTitleId`, then a name match against Ryujinx's own title list for
// an ID no other ROM holds), otherwise a stable, `p:`-prefixed substitute derived from the file path (NOT a real title ID — so the cover
// download only looks at the `titleId` field, see `ensureRyujinxCovers`). Missing/empty `game_dirs` -> empty list.
function findInstalledGames(configRoot, extraDirs = []) {
    const gameDirs = readGameDirs(configRoot, extraDirs);
    const files = [];
    for (const dir of gameDirs) files.push(...walkFilesByExtension(dir, ROM_EXTENSIONS, { maxDepth: MAX_SCAN_DEPTH }));

    const kept = files.filter((file) => !isLikelyUpdateOrDlc(path.basename(file)) && !isLikelyUpdateOrDlc(path.basename(path.dirname(file))));
    // a folder holding several games' ROMs (a flattened collection) is read like a scanned root: each ROM by its own name
    const romsPerDir = new Map();
    for (const file of kept) romsPerDir.set(path.dirname(file), (romsPerDir.get(path.dirname(file)) || 0) + 1);
    const sharedDir = (dir) => gameDirs.includes(dir) || romsPerDir.get(dir) > 1;
    const roms = kept.map((file) => ({ file, ...findRomTitleId(file, gameDirs, sharedDir(path.dirname(file))) }));
    const known = readKnownTitles(configRoot);
    const claimed = new Set(roms.map((r) => r.titleId).filter(Boolean));

    const games = [];
    const seenIds = new Set();
    for (const rom of roms) {
        const { file } = rom;
        const dir = path.dirname(file);
        const titleId = rom.titleId || matchKnownTitle(rom.names, known, claimed);

        // Scene-release pattern: the descriptive title is in the FOLDER name, the file name is a cryptic abbreviation
        // (e.g. "Metroid_Dread_NSW-VENOM/v-metroid_dread.xci") — prefer the folder name, UNLESS the file sits directly in a
        // `game_dirs` root (e.g. a flat "[titleId].xci" file) or in a folder of several games.
        const rawLabel = sharedDir(dir) ? path.basename(file) : path.basename(dir);
        const name = rom.title || (titleId && known.get(titleId)) || ryujinxGameLabel(rawLabel);

        const id = ryujinxGameId(titleId, file);
        if (seenIds.has(id)) continue;
        seenIds.add(id);

        games.push({
            id,
            name,
            path: file,
            titleId: titleId || null,
            cover: titleId ? resolveRyujinxCover(titleId) : null,
        });
    }
    return sortGamesByName(games);
}

// --- Cover (`api.nlib.cc`): `resolveRyujinxCover` (on disk only) / `ensureRyujinxCovers` (the visible entries'
// missing covers, by `params.titleId`) — the shared cover store (lib/launchers/shared/cover-cache.js) ---

const NLIB_API_BASE = 'https://api.nlib.cc/nx';
const COVER_ICON_SIZE = 256;

function nlibIconUrl(titleId, size = COVER_ICON_SIZE) {
    return `${NLIB_API_BASE}/${encodeURIComponent(titleId)}/icon/${size}`;
}

const covers = createCoverStore('ryujinx', 'jpg');
const { resolve: resolveRyujinxCover } = covers;
const ensureRyujinxCovers = covers.downloader({ keyField: 'titleId', url: (id) => nlibIconUrl(id), label: 'Ryujinx' });

// --- Ryujinx's own play bookkeeping: `<configRoot>/games/<title id, lowercase>/gui/metadata.json` ---
// `{ "title", "favorite", "timespan_played": "04:03:18.6603685", "last_played_utc": "2026-12-03T21:11:06.799348Z" | null }`
// (verified on the machine, Ryubing 1.3.3). `last_played_utc` is written when the game STARTS (a force-closed session keeps it, its
// time is lost); a title never started has `"00:00:00"` + `null`.

// A .NET `TimeSpan` in its "c" form (`[d.]hh:mm:ss[.fffffff]`) → ms; anything else → 0.
const TIMESPAN_RE = /^(?:(\d+)\.)?(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,7}))?$/;
function parseTimespanMs(text) {
    const m = TIMESPAN_RE.exec(String(text == null ? '' : text).trim());
    if (!m) return 0;
    const [, d, h, min, sec, frac] = m;
    const ms = (((Number(d || 0) * 24 + Number(h)) * 60 + Number(min)) * 60 + Number(sec)) * 1000 + Math.floor(Number(`0.${frac || 0}`) * 1000);
    return Number.isFinite(ms) ? ms : 0;
}

// One `metadata.json` text → `{ playtimeMs, lastPlayedAt (ms|null) }`, or `null` if it carries neither (never played) / is broken.
function parseGameMetadata(jsonText) {
    let meta;
    try { meta = JSON.parse(String(jsonText)); } catch (err) { return null; }
    if (!meta || typeof meta !== 'object') return null;
    const playtimeMs = parseTimespanMs(meta.timespan_played);
    const at = typeof meta.last_played_utc === 'string' ? Date.parse(meta.last_played_utc) : NaN;
    const lastPlayedAt = Number.isFinite(at) && at > 0 ? at : null;
    return playtimeMs > 0 || lastPlayedAt ? { playtimeMs, lastPlayedAt } : null;
}

const METADATA_TITLE_ID_RE = /^[0-9a-f]{16}$/i;
const metadataPath = (configRoot, titleId) => path.join(configRoot, 'games', String(titleId).toLowerCase(), 'gui', 'metadata.json');

// One game's bookkeeping (the details view) — `null` if there is none / no title ID (a `p:` row). Never throws.
function readGameMetadata(configRoot, titleId) {
    if (!titleId || !METADATA_TITLE_ID_RE.test(titleId)) return null;
    try {
        return parseGameMetadata(fs.readFileSync(metadataPath(configRoot, titleId), 'utf8'));
    } catch (err) {
        return null;
    }
}

// Every played game's bookkeeping → Map<TITLE ID (uppercase, as the scanned rows carry it), { playtimeMs, lastPlayedAt }>.
// A few small files (one folder per title Ryujinx ever listed); missing folder → an empty Map, never throws.
function readPlaytime(configRoot) {
    /** @type {Map<string, { playtimeMs: number, lastPlayedAt: number|null }>} */
    const out = new Map();
    let names = [];
    try { names = fs.readdirSync(path.join(configRoot, 'games')); } catch (err) { return out; }
    for (const name of names) {
        const pt = readGameMetadata(configRoot, name);
        if (pt) out.set(name.toUpperCase(), pt);
    }
    return out;
}

// The title of every game Ryujinx ever listed → Map<TITLE ID (uppercase), title> (Ryujinx's own name, ®/™ dropped) — what a ROM
// without an ID in its files is matched against, and the shown name of a ROM whose NFO has no title. Missing folder → an empty Map.
function readKnownTitles(configRoot) {
    /** @type {Map<string, string>} */
    const out = new Map();
    let names = [];
    try { names = fs.readdirSync(path.join(configRoot, 'games')); } catch (err) { return out; }
    for (const name of names) {
        if (!METADATA_TITLE_ID_RE.test(name)) continue;
        const meta = readJsonSync(metadataPath(configRoot, name)); // no / broken metadata.json → null
        const title = meta && typeof meta.title === 'string' ? meta.title.replace(/[®™©]/g, '').replace(/\s{2,}/g, ' ').trim() : '';
        if (title) out.set(name.toUpperCase(), title);
    }
    return out;
}

// "Recently played" from Ryujinx's own bookkeeping, on the scanned rows (the launch needs the ROM path, which only the scan knows) —
// a `p:` row (no title ID) is never in it; the launch-time `recentGames.ryujinx` list keeps those (`nativeRecent` in the registry).
// The cover is resolved live (a cover downloaded after the scan shows up without a rescan).
function recentFromGames(games, playtime, max = MAX_RECENT) {
    const played = (Array.isArray(games) ? games : [])
        .filter((g) => g && g.titleId && playtime.has(g.titleId) && playtime.get(g.titleId).lastPlayedAt)
        .map((g) => ({ ...g, cover: g.cover || resolveRyujinxCover(g.titleId), lastPlayedAt: playtime.get(g.titleId).lastPlayedAt }));
    return recentFromScannedGames(played, { kind: 'ryujinx', params: (g) => ({ path: g.path, titleId: g.titleId }) }, max);
}

module.exports = {
    RYUJINX_FLATPAK_ID,
    ryujinxConfigRoot,
    readGameDirs,
    isLikelyUpdateOrDlc,
    ryujinxGameLabel,
    ryujinxGameId,
    ryujinxGameArgs,
    findInstalledGames,
    parseTimespanMs,
    parseGameMetadata,
    readGameMetadata,
    readPlaytime,
    readKnownTitles,
    recentFromGames,
    resolveRyujinxCover,
    nlibIconUrl,
    NLIB_API_BASE,
    ensureRyujinxCovers,
};
