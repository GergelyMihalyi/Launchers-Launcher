// @ts-check
'use strict';

// A PSP game file's PARAM.SFO + ICON0.PNG — `.pbp` (embedded, shared/pbp-reader.js), `.iso` / `.cso` (ISO9660 `PSP_GAME/` behind the
// shared `reader(offset, length)` of shared/disc-image-reader.js) — and the disc id PPSSPP keys its `[PlayTime]` by.
// Format details: docs/dev/launchers/ppsspp.md

const path = require('path');
const { SECTOR_SIZE, MAX_DIR_SIZE, findDirEntry, readRootDirectory } = require('./shared/iso9660.js');
const { withDiscImageReader } = require('./shared/disc-image-reader.js');
const { parseParamSfo } = require('./shared/param-sfo.js');
const { extractPbpMeta, MAX_SFO_SIZE, MAX_ICON_SIZE } = require('./shared/pbp-reader.js');

/** @typedef {import('./shared/pbp-reader.js').DiscMeta} DiscMeta */

// PVD (sector 16) -> root-directory extent -> `PSP_GAME` subfolder -> `PARAM.SFO`/`ICON0.PNG` entry. `reader(offset, length)` is
// an abstract "read this byte range" function — plain sectors for `.iso`, block decoding for `.cso`. Broken / unknown structure →
// `null`, NEVER throws.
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

// The image is opened by the shared `withDiscImageReader`: an `.iso` as plain 2048-byte sectors, a `.cso` (CISO v0–v2) block by block
// through shared/cso-reader.js — told apart by the magic, not the extension.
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

// PPSSPP's own rule for a `.pbp` (Core/PSPLoaders.cpp `LoadParamSFOFromPBP`: "a lot of homebrew reuse real game disc IDs"): PSPSDK's
// `mksfo` writes `UCJS10041` into every package. The id is kept when ANY of these holds — otherwise PPSSPP makes up its own id, and the
// game's id here is the path hash (several homebrew packages must not collapse into one row).
const HOMEBREW_PREFIXES = ['NP', 'UL', 'UC'];
const HOMEBREW_REGIONS = 'AEHIJKUX';

/** @param {Record<string, any>} sfo @param {string} discId */
function pbpKeepsDiscId(sfo, discId) {
    const region = discId.length > 3 ? discId[2] : '';
    const systemVer = typeof sfo.PSP_SYSTEM_VER === 'string' ? sfo.PSP_SYSTEM_VER : '';
    return (Number(sfo.DISC_TOTAL) || 0) !== 0
        || !HOMEBREW_PREFIXES.includes(discId.slice(0, 2))
        || !region || !HOMEBREW_REGIONS.includes(region)
        || (systemVer !== '' && systemVer[0] >= '5');
}

/**
 * The disc id of a game file's parsed PARAM.SFO, or null (then its id is the path hash).
 * @param {Record<string, any>} sfo
 * @param {string} filePath
 * @returns {string|null}
 */
function ppssppDiscId(sfo, filePath) {
    const discId = typeof sfo.DISC_ID === 'string' ? sfo.DISC_ID.trim() : '';
    if (!discId) return null;
    if (path.extname(filePath).toLowerCase() === '.pbp' && !pbpKeepsDiscId(sfo, discId)) return null;
    return discId;
}

module.exports = { extractDiscMeta, ppssppDiscId };
