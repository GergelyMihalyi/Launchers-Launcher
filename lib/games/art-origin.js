// @ts-check
'use strict';

// Tells where a game's cover / background picture comes from (the details view's "Cover" / "Background" facts): from the picture's
// path — the manual-override folders, the launcher's own cache by subfolder, else the source's own files — or, with no cover, why there
// is none. Pure: the roots and the shown pictures are passed in. Background: docs/dev/games-panel.md#where-a-picture-comes-from

const path = require('path');
const { EMULATOR_REGISTRY } = require('../../shared/launcher-registry.js');

// The launcher's own cache subfolders (`covers/<dir>/` — lib/launchers/shared/cover-cache.js, the metadata heroes): downloaded from a
// service, or read out of the game's own files. A new cover cache folder = one row here (test/games/art-origin.test.js checks the
// `coverCacheDir` / `coverPath` / `resolveCachedCover` calls of lib/launchers/ against it).
/** @type {Record<string, { origin: 'downloaded'|'extracted', service?: string }>} */
const CACHE_ORIGINS = {
    ryujinx: { origin: 'downloaded', service: 'api.nlib.cc' },
    'ryujinx-meta': { origin: 'downloaded', service: 'api.nlib.cc' },
    pcsx2: { origin: 'downloaded', service: 'xlenore/ps2-covers' },
    dolphin: { origin: 'downloaded', service: 'GameTDB' },
    duckstation: { origin: 'downloaded', service: 'libretro-thumbnails' },
    recomplauncher: { origin: 'downloaded', service: 'RecompLauncher' },
    'recomplauncher-meta': { origin: 'downloaded', service: 'RecompLauncher' },
    cemu: { origin: 'extracted' },
    melonds: { origin: 'extracted' },
    ppsspp: { origin: 'extracted' },
};

// A source whose OWN folder holds pictures downloaded from a service (by the program itself or by the launcher into its folder):
// RetroArch's `thumbnails/`, Dolphin's `GameCovers/`.
/** @type {Record<string, string>} */
const OWN_FOLDER_SERVICES = { retroarch: 'libretro-thumbnails', dolphin: 'GameTDB' };

// The sources whose missing covers are downloaded → the row field the download is keyed by ('' = by name, always there).
/** @type {Record<string, string>} */
const NETWORK_COVER_KEYS = {
    retroarch: '',
    ...Object.fromEntries(EMULATOR_REGISTRY.filter((e) => e.networkCover).map((e) => [e.id, e.networkCover.keyField])),
};

/** @type {Record<string, string>} */
const SOURCE_NAMES = {
    steam: 'Steam', heroic: 'Heroic', lutris: 'Lutris', retroarch: 'RetroArch',
    ...Object.fromEntries(EMULATOR_REGISTRY.map((e) => [e.id, e.name])),
};

const isInside = (file, root) => {
    if (typeof root !== 'string' || !root) return false;
    const rel = path.relative(root, file);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

// The service a source's pictures come from (for a missing one: where it would have come from).
const serviceOf = (kind) => (CACHE_ORIGINS[kind] && CACHE_ORIGINS[kind].service) || OWN_FOLDER_SERVICES[kind] || null;

/**
 * @typedef {{ origin: 'manual'|'downloaded'|'extracted'|'cache'|'source', service?: string, path: string }} PictureOrigin
 * @typedef {{ origin: 'none', reason?: 'noKey'|'downloadOff'|'notDownloaded'|'none', service?: string }} NoPicture
 */

/**
 * One shown picture's origin from its path, `null` without one.
 * @param {string|null|undefined} picture
 * @param {{ kind: string, coversRoot: string, manualRoots: string[] }} where
 * @returns {PictureOrigin|null}
 */
function pictureOrigin(picture, { kind, coversRoot, manualRoots }) {
    if (typeof picture !== 'string' || !path.isAbsolute(picture)) return null;
    if (manualRoots.some((root) => isInside(picture, root))) return { origin: 'manual', path: picture };
    if (isInside(picture, coversRoot)) {
        const row = CACHE_ORIGINS[path.relative(coversRoot, picture).split(path.sep)[0]];
        return row ? { ...row, path: picture } : { origin: 'cache', path: picture };
    }
    const service = OWN_FOLDER_SERVICES[kind];
    return { origin: 'source', ...(service ? { service } : {}), path: picture };
}

/**
 * Why a game has no cover: a downloading source without the key it looks up by, with the download switched off, or with nothing
 * downloaded (the service had none, or it has not been fetched yet); any other source simply gives none.
 * @param {{ kind: string, params?: Record<string, any>, downloadOn: boolean }} facts
 * @returns {NoPicture}
 */
function missingCoverReason({ kind, params, downloadOn }) {
    if (!Object.prototype.hasOwnProperty.call(NETWORK_COVER_KEYS, kind)) return { origin: 'none', reason: 'none' };
    const key = NETWORK_COVER_KEYS[kind];
    if (key && !(params && params[key])) return { origin: 'none', reason: 'noKey' };
    const service = serviceOf(kind);
    return { origin: 'none', reason: downloadOn ? 'notDownloaded' : 'downloadOff', ...(service ? { service } : {}) };
}

/**
 * The details view's `art`: the source's name, the cover's and the background's origin.
 * @param {{ kind: string, params?: Record<string, any>, cover: string|null, hero: string|null, downloadOn: boolean,
 *   coversRoot: string, manualRoots: string[] }} input
 * @returns {{ source: string|null, cover: PictureOrigin|NoPicture, hero: PictureOrigin|NoPicture }}
 */
function describeArt({ kind, params, cover, hero, downloadOn, coversRoot, manualRoots }) {
    const where = { kind, coversRoot, manualRoots };
    return {
        source: SOURCE_NAMES[kind] || null,
        cover: pictureOrigin(cover, where) || missingCoverReason({ kind, params, downloadOn }),
        hero: pictureOrigin(hero, where) || { origin: 'none' },
    };
}

module.exports = { CACHE_ORIGINS, pictureOrigin, missingCoverReason, describeArt };
