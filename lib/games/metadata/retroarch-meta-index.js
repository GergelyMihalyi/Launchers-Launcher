// @ts-check
'use strict';

// One RetroArch playlist × its libretro `.rdb` → the details of its games, keyed by the playlist LABEL: the pure join
// (`joinPlaylistWithRdb`, shared with rdb-serial-metadata.js) + the scan worker's job (`SCAN_SOURCES.retroarchMeta` →
// `indexRetroarchPlaylist`). The index store around it (where the files are, when to rebuild, the reads): retroarch-metadata.js.
// Background: docs/dev/launchers/retroarch.md#details-metadata

const fs = require('fs');
const { parseRdb, rdbHex, rdbText } = require('../../launchers/shared/libretro-rdb.js');
const { parseRomLabel, compareVariants } = require('../../launchers/shared/rom-variants.js');
const { clipText } = require('../../text.js');
const { readJsonSync } = require('../../fs-read.js');

const MAX_DESCRIPTION = 700;
const MAX_GENRES = 4;
const MAX_PLAYERS = 16;
// The same guard as retroarch-library.js `MAX_PLAYLIST_BYTES` — a playlist needs a real `JSON.parse`.
const MAX_PLAYLIST_BYTES = 64 * 1024 * 1024;
const MAX_RDB_BYTES = 256 * 1024 * 1024; // the biggest shipped one (MAME) is ~30 MB

/** @param {unknown} v */
const text = (v) => (typeof v === 'string' ? v.trim() : '');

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
 * not a RARCHDB file → `null` (the caller keeps the old index). Synchronous — runs in the scan child process.
 * @param {string} lplPath @param {string} rdbPath
 */
function indexRetroarchPlaylist(lplPath, rdbPath) {
    if (fs.statSync(lplPath).size > MAX_PLAYLIST_BYTES || fs.statSync(rdbPath).size > MAX_RDB_BYTES) return null;
    const data = readJsonSync(lplPath);
    if (!data) return null;
    const items = Array.isArray(data && data.items) ? data.items.filter((it) => it && typeof it === 'object') : [];
    const db = parseRdb(fs.readFileSync(rdbPath));
    if (!db) return null;
    return joinPlaylistWithRdb(items, db.records);
}

module.exports = { indexRetroarchPlaylist, joinPlaylistWithRdb, rowMeta, itemDbKey, MAX_RDB_BYTES };
