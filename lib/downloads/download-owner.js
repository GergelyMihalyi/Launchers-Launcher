// @ts-check
'use strict';

// Whose download is it: the launcher (and the kind — covers or game details) a network download belongs to, from its target path — the
// per-launcher folders of the covers root (lib/launchers/shared/cover-cache.js and the metadata caches next to them) and RetroArch's
// own thumbnails folder. Pure. Background: docs/dev/infrastructure.md#download-activity

const path = require('path');

/** @typedef {{ launcherId: string, kind: 'covers'|'details' }} DownloadOwner */

// The covers-root folders that are neither `<launcher id>/` (covers) nor `<launcher id>-meta/` (game details); `null` = not shown (a
// service listing, a local index). `gametdb/` is decided by the database's file name (`gameTdbOwnersOf`).
/** @type {Record<string, DownloadOwner|null>} */
const OTHER_DIRS = {
    'steam-store': { launcherId: 'steam', kind: 'details' },
    'retroarch-meta': { launcherId: 'retroarch', kind: 'details' },
    'libretro-index': null,
    'rdb-meta': null,
};

const isInside = (/** @type {string} */ file, /** @type {string|null|undefined} */ root) => {
    if (typeof root !== 'string' || !root) return false;
    const rel = path.relative(root, file);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/**
 * @param {string} dest the download's target file
 * @param {{ coversRoot: string, retroarchRoot?: string|null, gameTdbOwners?: Record<string, string> }} where
 * @returns {DownloadOwner|null}
 */
function downloadOwner(dest, { coversRoot, retroarchRoot = null, gameTdbOwners = {} }) {
    if (typeof dest !== 'string' || !path.isAbsolute(dest)) return null;
    if (isInside(dest, coversRoot)) {
        const [dir, file = ''] = path.relative(coversRoot, dest).split(path.sep);
        if (!file) return null;
        if (dir === 'gametdb') {
            const db = file.split('.')[0];
            return Object.prototype.hasOwnProperty.call(gameTdbOwners, db) ? { launcherId: gameTdbOwners[db], kind: 'details' } : null;
        }
        if (Object.prototype.hasOwnProperty.call(OTHER_DIRS, dir)) return OTHER_DIRS[dir];
        if (dir.endsWith('-meta')) return { launcherId: dir.slice(0, -'-meta'.length), kind: 'details' };
        return { launcherId: dir, kind: 'covers' };
    }
    if (isInside(dest, retroarchRoot)) return { launcherId: 'retroarch', kind: 'covers' };
    return null;
}

/**
 * The GameTDB database → the emulator whose details it feeds (the descriptors' `metadata.gametdb.db`, lib/launchers/emulator-sources/).
 * @param {Record<string, any>} emulatorSources
 * @returns {Record<string, string>}
 */
function gameTdbOwnersOf(emulatorSources) {
    return Object.fromEntries(Object.entries(emulatorSources || {})
        .filter(([, d]) => d && d.metadata && d.metadata.gametdb && d.metadata.gametdb.db)
        .map(([id, d]) => [d.metadata.gametdb.db, id]));
}

module.exports = { downloadOwner, gameTdbOwnersOf, OTHER_DIRS };
