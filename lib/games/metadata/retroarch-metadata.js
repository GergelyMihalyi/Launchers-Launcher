// @ts-check
'use strict';

// Genre / developer / year / max. players (+ the description where the database has one — PlayStation) of the RetroArch games, from
// RetroArch's OWN content database: the libretro-database `.rdb` files it scans the playlists with (the flatpak ships all of them inside
// the app). Local files only — no network, no switch (like Steam's own caches).
//
// The scan worker (`SCAN_SOURCES.retroarchMeta`) joins one system's playlist with its `.rdb` (`indexRetroarchPlaylist`): the item's
// `crc32` (`<CRC>|crc`, or `<serial>|serial` on the disc systems) → the database row; the fields that row lacks come from the rows of the
// same name, then from the other versions of the same title (`parseRomLabel(…).key` of rom-variants.js, best version first — the NES
// database keeps the genre / developer on another dump's row). The result is keyed by the playlist LABEL (RetroArch names a ROM after its
// database row, so every copy shares it — the key the details entry carries too) and goes to `covers/retroarch-meta/<System>.json`; it is
// rebuilt when the playlist or the database file changed. The details view only reads this index. Under `covers/` → "Clear cache" drops
// it. Background: docs/dev/launchers/retroarch.md#details-metadata

const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { parseRdb, rdbHex, rdbText } = require('../../launchers/shared/libretro-rdb.js');
const { parseRomLabel, compareVariants } = require('../../launchers/shared/rom-variants.js');
const { RETROARCH_FLATPAK_ID, listPlaylistFiles, systemNameFromFile } = require('../../launchers/retroarch-library.js');
const { cfgValue } = require('../../emu-config/ini-text.js');
const { expandHome } = require('../../emu-config/config-dir.js');
const { flatpakInstallations, flatpakAppFilesDir } = require('../../xdg.js');
const { writeFileAtomic } = require('../../fs-atomic.js');
const { clipText } = require('../../parse.js');

const INDEX_VERSION = 1;
const MAX_DESCRIPTION = 700;
const MAX_GENRES = 4;
const MAX_PLAYERS = 16;
// The same guard as retroarch-library.js `MAX_PLAYLIST_BYTES` — a playlist needs a real `JSON.parse`.
const MAX_PLAYLIST_BYTES = 64 * 1024 * 1024;
const MAX_RDB_BYTES = 256 * 1024 * 1024; // the biggest shipped one (MAME) is ~30 MB
// The indexes held in memory (a system's is ≤ ~1 MB of JSON; the details view mostly stays in one system).
const INDEX_CACHE_MAX = 4;
// Inside a flatpak, RetroArch's `/app/…` is the app's files folder on the host.
const FLATPAK_APP_PREFIX = '/app/';
const BUILTIN_RDB_DIR = '/app/share/libretro/database/rdb';
const DISTRO_RDB_DIR = '/usr/share/libretro/database/rdb';

/** @param {unknown} v */
const text = (v) => (typeof v === 'string' ? v.trim() : '');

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

/** A playlist item's database key: `CRC:<hex>` / `SERIAL:<serial>`, or `''` (not identified). @param {unknown} crc32 */
function itemDbKey(crc32) {
    const m = /^([^|]+)\|(crc|serial)$/i.exec(text(crc32));
    if (!m) return '';
    const v = m[1].trim().toUpperCase();
    if (m[2].toLowerCase() === 'crc') return /^[0-9A-F]{1,8}$/.test(v) && !/^0+$/.test(v) ? `CRC:${v.padStart(8, '0')}` : '';
    return v ? `SERIAL:${v}` : '';
}

/**
 * One database row → the details fields it has. Pure.
 * @param {Record<string, any>} row
 * @returns {{ description?: string, developer?: string, genres?: string[], year?: number, players?: number }}
 */
function rowMeta(row) {
    /** @type {{ description?: string, developer?: string, genres?: string[], year?: number, players?: number }} */
    const out = {};
    const name = text(row.name);
    const desc = text(row.description).replace(/\r/g, '');
    // Many databases repeat the name as the "description" (with or without the region) — that is no description.
    if (desc && parseRomLabel(desc).key !== parseRomLabel(name).key) out.description = clipText(desc, MAX_DESCRIPTION);
    const developer = text(row.developer) || text(row.publisher);
    if (developer) out.developer = clipText(developer, 120);
    const genre = text(row.genre);
    if (genre && genre !== 'N/A') {
        const genres = [...new Set(genre.split(/\s+\/\s+/).map((g) => g.trim()).filter(Boolean))].slice(0, MAX_GENRES);
        if (genres.length) out.genres = genres;
    }
    const year = Number(row.releaseyear);
    if (Number.isInteger(year) && year >= 1950 && year <= 2100) out.year = year;
    const players = Number(row.users);
    if (Number.isInteger(players) && players >= 1 && players <= MAX_PLAYERS) out.players = players;
    return out;
}

/** @param {Map<string, any[]>} m @param {string} key @param {any} row */
function pushTo(m, key, row) {
    const list = m.get(key);
    if (list) list.push(row);
    else m.set(key, [row]);
}

/**
 * The playlist items × the database rows → `{ <label>: meta | null }` for every labelled item (null = nothing found — not looked up
 * again). The fields come from the first row that has them, in this order: the rows of the item's CRC / serial (one dump often has a bare
 * row + a full one), the rows named like the label, the rows named like those, then the other versions of the title — of the label's AND
 * of the matched rows' names (a playlist scanned with an older database keeps the old name: `Xevious (Namco) (Japan)` is `Xevious (Japan)`
 * today, and its genre sits on the `Xevious (Japan) (En)` row). Pure.
 * @param {Array<{ label?: unknown, crc32?: unknown }>} items
 * @param {Record<string, any>[]} records
 * @returns {Record<string, any>}
 */
function joinPlaylistWithRdb(items, records) {
    /** @type {Map<string, string>} label → its database key */
    const wanted = new Map();
    for (const it of Array.isArray(items) ? items : []) {
        const label = text(it && it.label);
        if (label && !wanted.has(label)) wanted.set(label, itemDbKey(it.crc32));
    }
    const dbKeys = new Set([...wanted.values()].filter(Boolean));
    /** @type {Map<string, any[]>} */
    const byDbKey = new Map();
    /** @type {Map<string, any[]>} */
    const byName = new Map();
    /** @type {Map<string, any[]>} */
    const byTitle = new Map();
    for (const row of Array.isArray(records) ? records : []) {
        const crc = rdbHex(row.crc);
        if (crc && dbKeys.has(`CRC:${crc}`)) pushTo(byDbKey, `CRC:${crc}`, row);
        const serial = rdbText(row.serial).toUpperCase();
        if (serial && dbKeys.has(`SERIAL:${serial}`)) pushTo(byDbKey, `SERIAL:${serial}`, row);
        const name = text(row.name);
        if (!name) continue;
        pushTo(byName, name, row);
        pushTo(byTitle, parseRomLabel(name).key, row);
    }
    /** @type {Map<string, any[]>} the title groups, best version first (sorted once) */
    const sortedTitles = new Map();
    const titleRows = (name) => {
        const key = parseRomLabel(name).key;
        let rows = sortedTitles.get(key);
        if (!rows) {
            rows = (byTitle.get(key) || []).map((row) => ({ label: text(row.name), row })).sort(compareVariants).map((x) => x.row);
            sortedTitles.set(key, rows);
        }
        return rows;
    };
    /** @type {Map<string, any>} built as a Map: a `__proto__` label must stay a plain key */
    const out = new Map();
    for (const [label, dbKey] of wanted) {
        const own = (dbKey && byDbKey.get(dbKey)) || [];
        const names = [...new Set([label, ...own.map((r) => text(r.name)).filter(Boolean)])];
        const candidates = [...own, ...names.flatMap((n) => byName.get(n) || []), ...names.flatMap(titleRows)];
        /** @type {Record<string, any>} */
        const meta = {};
        const seen = new Set();
        for (const row of candidates) {
            if (seen.has(row)) continue;
            seen.add(row);
            for (const [k, v] of Object.entries(rowMeta(row))) if (!(k in meta)) meta[k] = v;
        }
        out.set(label, Object.keys(meta).length ? meta : null);
    }
    return Object.fromEntries(out);
}

/**
 * The scan worker's job (`SCAN_SOURCES.retroarchMeta`): one playlist + its `.rdb` → `{ <label>: meta | null }`. Unreadable / too big /
 * not a RARCHDB file → `null` (the caller keeps the old index). Synchronous — runs in the worker thread.
 * @param {string} lplPath @param {string} rdbPath
 */
function indexRetroarchPlaylist(lplPath, rdbPath) {
    if (fs.statSync(lplPath).size > MAX_PLAYLIST_BYTES || fs.statSync(rdbPath).size > MAX_RDB_BYTES) return null;
    const data = JSON.parse(fs.readFileSync(lplPath, 'utf8'));
    const items = Array.isArray(data && data.items) ? data.items.filter((it) => it && typeof it === 'object') : [];
    const db = parseRdb(fs.readFileSync(rdbPath));
    if (!db) return null;
    return joinPlaylistWithRdb(items, db.records);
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
    /** @type {Map<string, { mtimeMs: number, data: any }>} insertion order = least recently used first */
    const indexCache = new Map();
    /** @type {Map<string, Promise<void>>} */
    const inflight = new Map();
    // `<system>\n<label>` keys that already triggered a re-index this run (a ROM the database does not know must not re-index on every open).
    const missRequested = new Set();

    const indexPath = (system) => path.join(cacheDir, `${system}.json`);

    async function readIndex(system) {
        const file = indexPath(system);
        let st;
        try {
            st = await fsp.stat(file);
        } catch {
            return null;
        }
        const hit = indexCache.get(system);
        if (hit && hit.mtimeMs === st.mtimeMs) {
            indexCache.delete(system);
            indexCache.set(system, hit);
            return hit.data;
        }
        try {
            const data = JSON.parse(await fsp.readFile(file, 'utf8'));
            if (!data || data.version !== INDEX_VERSION || !data.entries || typeof data.entries !== 'object') return null;
            indexCache.delete(system);
            indexCache.set(system, { mtimeMs: st.mtimeMs, data });
            while (indexCache.size > INDEX_CACHE_MAX) indexCache.delete(indexCache.keys().next().value);
            return data;
        } catch {
            return null;
        }
    }

    /** One system: (re-)index when its playlist or its database file changed. Never throws. @param {string} system */
    async function refreshSystem(system) {
        const root = configRoot();
        if (!root || !safeSystemName(system)) return;
        const lplPath = path.join(root, 'playlists', `${system}.lpl`);
        const rdbPath = await findRdbFile(await retroarchRdbDirs(root, { homeDir, installations }), system);
        if (!rdbPath) return; // a playlist without a database (a custom one, or no databases at all)
        const [lplSig, rdbSig] = await Promise.all([fileSig(lplPath), fileSig(rdbPath)]);
        if (!lplSig || !rdbSig) return;
        const old = await readIndex(system);
        if (old && old.lplSig === lplSig && old.rdbPath === rdbPath && old.rdbSig === rdbSig) return;
        const entries = await runIndex(lplPath, rdbPath);
        if (!entries) {
            log(`[retroarch-meta] ${system}: unreadable playlist or database`);
            return;
        }
        await fsp.mkdir(cacheDir, { recursive: true });
        writeFileAtomic(indexPath(system), JSON.stringify({ version: INDEX_VERSION, lplSig, rdbPath, rdbSig, entries }));
        const values = Object.values(entries);
        log(`[retroarch-meta] ${system}: ${values.length} games indexed, ${values.filter(Boolean).length} with details`);
    }

    /** @param {string} system */
    function refreshOnce(system) {
        if (inflight.has(system)) return inflight.get(system);
        const job = refreshSystem(system)
            .catch((err) => log(`[retroarch-meta] ${system} error: ${err.message}`))
            .finally(() => inflight.delete(system));
        inflight.set(system, job);
        return job;
    }

    /** Every playlist, one after the other (the background step after the startup warmup). Never throws. */
    async function refresh() {
        const root = configRoot();
        if (!root) return;
        for (const file of listPlaylistFiles(path.join(root, 'playlists'))) await refreshOnce(systemNameFromFile(file));
    }

    /**
     * The details of a RetroArch game (its playlist label), from the index only. A label the index does not know yet → one background
     * re-index of its system (the playlist changed since).
     * @param {unknown} system @param {unknown} label
     */
    async function get(system, label) {
        if (!safeSystemName(system) || typeof label !== 'string' || !label) return null;
        const sys = /** @type {string} */ (system);
        const index = await readIndex(sys);
        if (index && Object.hasOwn(index.entries, label)) return index.entries[label];
        if (!missRequested.has(`${sys}\n${label}`)) {
            missRequested.add(`${sys}\n${label}`);
            refreshOnce(sys);
        }
        return null;
    }

    /**
     * The Games panel filter: a system's whole index (`{ <label>: meta | null }`), or null. Never re-indexes. @param {unknown} system
     */
    async function peek(system) {
        if (!safeSystemName(system)) return null;
        const index = await readIndex(/** @type {string} */ (system));
        return index ? index.entries : null;
    }

    return { get, refresh, peek };
}

module.exports = {
    createRetroarchMetadata, indexRetroarchPlaylist, joinPlaylistWithRdb, rowMeta, itemDbKey, retroarchRdbDirs, findRdbFile, fileSig,
    MAX_RDB_BYTES,
};
