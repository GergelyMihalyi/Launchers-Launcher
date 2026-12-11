// @ts-check
'use strict';

// Genre / developer / year / max. players (+ the description where the database has one — PlayStation) of the RetroArch games, from
// RetroArch's OWN content database: the libretro-database `.rdb` files it scans the playlists with (the flatpak ships all of them inside
// the app). Local files only — no network, no switch (like Steam's own caches).
//
// The scan worker (`SCAN_SOURCES.retroarchMeta`) joins one system's playlist with its `.rdb` (`indexRetroarchPlaylist`,
// retroarch-meta-index.js): the item's
// `crc32` (`<CRC>|crc`, or `<serial>|serial` on the disc systems) → the database row; the fields that row lacks come from the rows of the
// same name, then from the other versions of the same title (`parseRomLabel(…).key` of rom-variants.js, best version first — the NES
// database keeps the genre / developer on another dump's row). The result is keyed by the playlist LABEL (RetroArch names a ROM after its
// database row, so every copy shares it — the key the details entry carries too) and goes to `covers/retroarch-meta/<System>.json`; it is
// rebuilt when the playlist or the database file changed. The details view only reads this index. Under `covers/` → "Clear cache" drops
// it. Background: docs/dev/launchers/retroarch.md#details-metadata

const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { RETROARCH_FLATPAK_ID, listPlaylistFiles, systemNameFromFile } = require('../../launchers/retroarch-library.js');
const { cfgValue } = require('../../emu-config/ini-text.js');
const { expandHome } = require('../../emu-config/config-dir.js');
const { flatpakInstallations, flatpakAppFilesDir } = require('../../xdg.js');
const { createMetadataIndexStore } = require('./metadata-index-store.js');

const INDEX_VERSION = 1;
// Inside a flatpak, RetroArch's `/app/…` is the app's files folder on the host.
const FLATPAK_APP_PREFIX = '/app/';
const BUILTIN_RDB_DIR = '/app/share/libretro/database/rdb';
const DISTRO_RDB_DIR = '/usr/share/libretro/database/rdb';

/** A playlist (system) name usable as a file name. @param {unknown} s */
function safeSystemName(s) {
    return typeof s === 'string' && s.length > 0 && s.length <= 200 && !/[/\\\0]/.test(s) && !s.startsWith('.');
}

/**
 * A database folder value of `retroarch.cfg` → host paths: `~` expanded, a flatpak's `/app/…` → the app's files folder in each
 * installation, relative → under the config root.
 * @param {string} value @param {{ configRoot: string, homeDir: string, installations: string[] }} o
 */
function hostPaths(value, { configRoot, homeDir, installations }) {
    if (!value || value === 'default') return [];
    const v = expandHome(value, homeDir);
    if (v.startsWith(FLATPAK_APP_PREFIX)) {
        return installations.map((inst) => path.join(flatpakAppFilesDir(inst, RETROARCH_FLATPAK_ID), v.slice(FLATPAK_APP_PREFIX.length)));
    }
    return [path.isAbsolute(v) ? v : path.resolve(configRoot, v)];
}

/**
 * The folders that may hold the `.rdb` files, most specific first: `retroarch.cfg` `content_database_path`, `<config>/database/rdb` (the
 * online updater's default), the flatpak's built-in one, the distro package's.
 * @param {string} configRoot
 * @param {{ homeDir?: string, installations?: string[] }} [opts]
 * @returns {Promise<string[]>}
 */
async function retroarchRdbDirs(configRoot, { homeDir = os.homedir(), installations = flatpakInstallations(homeDir) } = {}) {
    if (!configRoot) return [];
    let cfg = '';
    try {
        cfg = await fsp.readFile(path.join(configRoot, 'retroarch.cfg'), 'utf8');
    } catch { /* no cfg → the defaults */ }
    const o = { configRoot, homeDir, installations };
    return [...new Set([
        ...hostPaths(cfgValue(cfg, 'content_database_path') || '', o),
        path.join(configRoot, 'database', 'rdb'),
        ...hostPaths(BUILTIN_RDB_DIR, o),
        DISTRO_RDB_DIR,
    ])];
}

/** The first `<dir>/<system>.rdb` that is a file, or `null`. @param {string[]} dirs @param {string} system */
async function findRdbFile(dirs, system) {
    for (const dir of dirs) {
        const p = path.join(dir, `${system}.rdb`);
        try {
            if ((await fsp.stat(p)).isFile()) return p;
        } catch { /* next */ }
    }
    return null;
}

/** `<size>:<mtime>` of a file, or `''`. @param {string} p */
async function fileSig(p) {
    try {
        const st = await fsp.stat(p);
        return `${st.size}:${Math.round(st.mtimeMs)}`;
    } catch {
        return '';
    }
}

/**
 * @param {Object} deps
 * @param {string} deps.cacheDir `covers/retroarch-meta`
 * @param {() => string} deps.configRoot RetroArch's config root (by the added variant)
 * @param {(lplPath: string, rdbPath: string) => Promise<Record<string, any> | null>} deps.runIndex the worker job
 * @param {(msg: string) => void} [deps.log]
 * @param {string} [deps.homeDir]
 * @param {string[]} [deps.installations] the flatpak installations (tests)
 */
function createRetroarchMetadata({ cacheDir, configRoot, runIndex, log = () => {}, homeDir, installations }) {
    // Every system's index stays in memory (all of them ≈ 1 MB of JSON on the test machine): the filter's facets build walks every
    // system in turn, so a smaller LRU would never hit and parse them all again at each build.
    const store = createMetadataIndexStore({
        cacheDir, version: INDEX_VERSION, tag: 'retroarch-meta', rebuild: refreshSystem, log,
    });

    /** One system: (re-)index when its playlist or its database file changed. Never throws. @param {string} system */
    async function refreshSystem(system) {
        const root = configRoot();
        if (!root || !safeSystemName(system)) return;
        const lplPath = path.join(root, 'playlists', `${system}.lpl`);
        const rdbPath = await findRdbFile(await retroarchRdbDirs(root, { homeDir, installations }), system);
        if (!rdbPath) return; // a playlist without a database (a custom one, or no databases at all)
        const [lplSig, rdbSig] = await Promise.all([fileSig(lplPath), fileSig(rdbPath)]);
        if (!lplSig || !rdbSig) return;
        const old = await store.read(system);
        if (old && old.lplSig === lplSig && old.rdbPath === rdbPath && old.rdbSig === rdbSig) return;
        const entries = await runIndex(lplPath, rdbPath);
        if (!entries) {
            log(`[retroarch-meta] ${system}: unreadable playlist or database`);
            return;
        }
        await store.write(system, { lplSig, rdbPath, rdbSig, entries });
    }

    /** Every playlist, one after the other (the background step after the startup warmup). Never throws. */
    async function refresh() {
        const root = configRoot();
        if (!root) return;
        for (const file of listPlaylistFiles(path.join(root, 'playlists'))) await store.refreshOnce(systemNameFromFile(file));
    }

    /**
     * The details of a RetroArch game (its playlist label), from the index only. A label the index does not know yet → one background
     * re-index of its system (the playlist changed since).
     * @param {unknown} system @param {unknown} label
     */
    async function get(system, label) {
        if (!safeSystemName(system) || typeof label !== 'string' || !label) return null;
        const sys = /** @type {string} */ (system);
        const index = await store.read(sys);
        if (index && Object.hasOwn(index.entries, label)) return index.entries[label];
        store.missed(sys, `${sys}\n${label}`); // a ROM the database does not know must not re-index on every open
        return null;
    }

    /**
     * The Games panel filter: a system's whole index (`{ <label>: meta | null }`), or null. Never re-indexes. @param {unknown} system
     */
    async function peek(system) {
        if (!safeSystemName(system)) return null;
        const index = await store.read(/** @type {string} */ (system));
        return index ? index.entries : null;
    }

    return { get, refresh, peek };
}

module.exports = { createRetroarchMetadata, retroarchRdbDirs, findRdbFile, fileSig };
