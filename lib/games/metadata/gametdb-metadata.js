// @ts-check
'use strict';

// Description / developer / genres / year / max. players of the disc-based emulator games from GameTDB (https://www.gametdb.com) — the free, key-less
// database the Wii / Wii U loaders use. One zipped XML per platform (`wiitdb` [Wii + GameCube], `wiiutdb`, `dstdb`, `ps3tdb`; 0.5–3 MB),
// downloaded ONLY for a platform the machine has games of, ONLY with the `coverDownload` switch, refreshed after `ZIP_TTL_MS`.
//
// The zip stays on disk (`covers/gametdb/<db>.zip`), and the scan worker (`SCAN_SOURCES.gametdb`) extracts the rows of the machine's own
// games into a small index (`covers/gametdb/<source>.json`, keyed by the details entry's param — the Cemu index maps its `titleId` to the
// product id). The details view only reads this index: no network, no XML at click time. A game missing from the index (added since)
// triggers one background re-index. Everything under `covers/` → "Clear cache" drops it. Background: docs/dev/games-panel.md#details-view

const fsp = require('fs/promises');
const fs = require('fs');
const path = require('path');
const { listZipEntriesFromFile, extractZipEntry } = require('../../launchers/shared/zip-reader.js');
const { decodeHtmlEntities } = require('./steam-metadata.js');
const { writeFileAtomic } = require('../../fs-atomic.js');
const { clipText } = require('../../parse.js');

const GAMETDB_BASE = 'https://www.gametdb.com';
const ZIP_TTL_MS = 45 * 24 * 60 * 60 * 1000;
const INDEX_VERSION = 2; // 2: + `players` (the Games panel filter)
const MAX_DESCRIPTION = 700;
const MAX_GENRES = 4;
const MAX_PLAYERS = 16;
// A GameTDB id: Wii / GameCube / Wii U 6 characters, DS 4, PS3 a 9-character serial. A lookup key may also be a 16-hex Cemu title id.
const ID_RE = /^[A-Z0-9]{4,10}$/;
const KEY_RE = /^[A-Z0-9]{4,16}$/;

/**
 * A covered emulator (the `metadata.gametdb` field of its descriptor, lib/launchers/emulator-sources/): its database + how to get the
 * GameTDB id from a library row, and the lookup key from the details entry's `params` (the same value for the favorite / recent entries,
 * which only carry the launch params).
 * @typedef {{ db: string, query: string, rowKey: (row: any) => any, rowTdbId: (row: any) => any, paramKey: (p: any) => any }} GameTdbSource
 */

/** @param {unknown} v @param {RegExp} [re] */
function normId(v, re = ID_RE) {
    const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
    return re.test(s) ? s : null;
}

// The same game in another region: the id without its region character (Wii / GC / Wii U: the 4th of 6, DS: the 4th of 4). PS3 serials
// have no such scheme → null. A PAL row often has no English synopsis while its NTSC sibling has.
/** @param {string} id */
function familyKey(id) {
    if (id.length === 6) return `${id.slice(0, 3)}_${id.slice(4)}`;
    if (id.length === 4) return id.slice(0, 3);
    return null;
}

/** @param {string} s */
function xmlText(s) {
    return decodeHtmlEntities(String(s)).replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

// `action,2d platformer` → `Action`, `2D Platformer`.
/** @param {string} s */
function genreLabel(s) {
    return s.trim().replace(/\b(\d)d\b/gi, '$1D').replace(/\b(rpg|fps|mmo)\b/gi, (m) => m.toUpperCase())
        .replace(/(^|\s)([a-z])/g, (m, sp, c) => sp + c.toUpperCase());
}

/**
 * One `<game>` block → `{ id, meta }` (meta fields only when present). Pure.
 * @param {string} block
 */
function parseGameBlock(block) {
    const idm = /<id>([^<]*)<\/id>/.exec(block);
    const id = idm ? normId(idm[1]) : null;
    if (!id) return null;
    /** @type {{ description?: string, developer?: string, genres?: string[], year?: number, players?: number }} */
    const meta = {};
    const en = /<locale lang="EN">([\s\S]*?)<\/locale>/.exec(block);
    const syn = en ? /<synopsis>([\s\S]*?)<\/synopsis>/.exec(en[1]) : null;
    if (syn) {
        const d = clipText(xmlText(syn[1]), MAX_DESCRIPTION);
        if (d) meta.description = d;
    }
    const dev = /<developer>([^<]*)<\/developer>/.exec(block);
    const pub = /<publisher>([^<]*)<\/publisher>/.exec(block);
    const developer = xmlText((dev && dev[1]) || '') || xmlText((pub && pub[1]) || '');
    if (developer) meta.developer = clipText(developer, 120);
    const genre = /<genre>([^<]*)<\/genre>/.exec(block);
    if (genre) {
        const genres = xmlText(genre[1]).split(',').map(genreLabel).filter(Boolean).slice(0, MAX_GENRES);
        if (genres.length) meta.genres = genres;
    }
    const year = /<date year="(\d{4})"/.exec(block);
    if (year && Number(year[1]) > 1970) meta.year = Number(year[1]);
    // `<input players="4">` = on one console (online play is the separate `<wi-fi players>`)
    const players = /<input\b[^>]*\bplayers="(\d+)"/.exec(block);
    if (players && Number(players[1]) >= 1 && Number(players[1]) <= MAX_PLAYERS) meta.players = Number(players[1]);
    return { id, meta };
}

/**
 * The XML of a GameTDB database → `{ <id>: meta | null }` for the asked ids. A missing description / field is taken from the same
 * game's other-region row. Pure.
 * @param {string} xml
 * @param {string[]} ids
 * @returns {Record<string, any>}
 */
function parseGameTdbXml(xml, ids) {
    const wanted = new Set(ids.map((id) => normId(id)).filter(Boolean));
    const families = new Set([...wanted].map(familyKey).filter(Boolean));
    /** @type {Map<string, any>} */
    const exact = new Map();
    /** @type {Map<string, any>} */
    const byFamily = new Map();
    const re = /<game\b[^>]*>([\s\S]*?)<\/game>/g;
    let m;
    while ((m = re.exec(xml)) !== null) {
        const idm = /<id>([^<]*)<\/id>/.exec(m[1]);
        const id = idm ? normId(idm[1]) : null;
        if (!id) continue;
        const fam = familyKey(id);
        const isWanted = wanted.has(id);
        if (!isWanted && !(fam && families.has(fam))) continue;
        const parsed = parseGameBlock(m[1]);
        if (!parsed) continue;
        if (isWanted) exact.set(id, parsed.meta);
        // The family's best row: the one with a description (the first such wins).
        if (fam && families.has(fam)) {
            const prev = byFamily.get(fam);
            if (!prev || (!prev.description && parsed.meta.description)) byFamily.set(fam, parsed.meta);
        }
    }
    /** @type {Record<string, any>} */
    const out = {};
    for (const id of wanted) {
        const own = exact.get(id) || null;
        const fam = familyKey(id);
        const sib = fam ? byFamily.get(fam) || null : null;
        const meta = { ...(sib || {}), ...(own || {}) };
        if (own && !own.description && sib && sib.description) meta.description = sib.description;
        out[id] = Object.keys(meta).length ? meta : null;
    }
    return out;
}

/**
 * The scan worker's job (`SCAN_SOURCES.gametdb`): the downloaded zip → the metadata of the asked ids. Unreadable / not a GameTDB zip →
 * null (the caller keeps the old index). Synchronous — runs in the worker thread.
 * @param {string} zipPath
 * @param {string[]} ids
 */
function indexGameTdbZip(zipPath, ids) {
    const entry = listZipEntriesFromFile(zipPath).find((e) => /\.xml$/i.test(e.name));
    if (!entry) return null;
    const xml = extractZipEntry(fs.readFileSync(zipPath), entry);
    if (!xml) return null;
    return parseGameTdbXml(xml.toString('utf8'), ids);
}

/**
 * @param {Object} deps
 * @param {Record<string, GameTdbSource>} deps.sources the covered emulators by source id (the descriptors' `metadata.gametdb`)
 * @param {string} deps.cacheDir `covers/gametdb`
 * @param {(source: string) => Promise<any[]>} deps.loadRows the games-ipc loader (`loadGames(id)` — warm after the startup warmup)
 * @param {(zipPath: string, ids: string[]) => Promise<Record<string, any> | null>} deps.runIndex the worker job
 * @param {(url: string, dest: string) => Promise<any>} deps.download a downloader for the zip (truthy / `{ ok }` = success)
 * @param {() => boolean} deps.allowNetwork the `coverDownload` switch
 * @param {(msg: string) => void} [deps.log]
 * @param {() => number} [deps.now]
 */
function createGameTdb({ sources, cacheDir, loadRows, runIndex, download, allowNetwork, log = () => {}, now = Date.now }) {
    /** @type {Map<string, { mtimeMs: number, data: any }>} */
    const indexCache = new Map();
    /** @type {Map<string, Promise<void>>} */
    const inflight = new Map();
    // Keys that already triggered a re-index this run — a game without a GameTDB id (no `product_code`) is never in the index, and must not
    // re-index on every details open.
    const missRequested = new Set();

    const zipPath = (db) => path.join(cacheDir, `${db}.zip`);
    const indexPath = (source) => path.join(cacheDir, `${source}.json`);

    async function readIndex(source) {
        const file = indexPath(source);
        let st;
        try {
            st = await fsp.stat(file);
        } catch {
            return null;
        }
        const hit = indexCache.get(source);
        if (hit && hit.mtimeMs === st.mtimeMs) return hit.data;
        try {
            const data = JSON.parse(await fsp.readFile(file, 'utf8'));
            if (!data || data.version !== INDEX_VERSION || !data.entries) return null;
            indexCache.set(source, { mtimeMs: st.mtimeMs, data });
            return data;
        } catch {
            return null;
        }
    }

    // Downloads the zip when missing / older than the TTL (only with the switch). A failure keeps the old zip. → its mtime, or 0.
    async function ensureZip(src) {
        const file = zipPath(src.db);
        const mtime = () => fsp.stat(file).then((s) => s.mtimeMs, () => 0);
        const have = await mtime();
        if (have && now() - have < ZIP_TTL_MS) return have;
        if (!allowNetwork()) return have;
        await fsp.mkdir(cacheDir, { recursive: true });
        const res = await download(`${GAMETDB_BASE}/${src.db}.zip?${src.query}`, file);
        const ok = res === true || (res && res.ok);
        log(ok ? `[gametdb] ${src.db} downloaded` : `[gametdb] ${src.db} download failed${have ? ' — keeping the old copy' : ''}`);
        return mtime();
    }

    /** One source: rows → (download) → (re-index when the zip or the set of games changed). Never throws. @param {string} source */
    async function refreshSource(source) {
        const src = sources[source];
        const rows = await loadRows(source).catch(() => []);
        /** @type {Map<string, string>} key → GameTDB id */
        const pairs = new Map();
        for (const r of Array.isArray(rows) ? rows : []) {
            const key = normId(r && src.rowKey(r), KEY_RE);
            const tdbId = normId(r && src.rowTdbId(r));
            if (key && tdbId) pairs.set(key, tdbId);
        }
        if (!pairs.size) return;
        const zipMtimeMs = await ensureZip(src);
        if (!zipMtimeMs) return;
        const old = await readIndex(source);
        const complete = old && old.zipMtimeMs === zipMtimeMs && [...pairs.keys()].every((k) => k in old.entries);
        if (complete) return;
        const byId = await runIndex(zipPath(src.db), [...new Set(pairs.values())]);
        if (!byId) {
            log(`[gametdb] ${src.db}: unreadable database`);
            return;
        }
        /** @type {Record<string, any>} */
        const entries = {};
        for (const [key, tdbId] of pairs) entries[key] = byId[tdbId] || null;
        await fsp.mkdir(cacheDir, { recursive: true });
        writeFileAtomic(indexPath(source), JSON.stringify({ version: INDEX_VERSION, zipMtimeMs, entries }));
        const found = Object.values(entries).filter((e) => e && e.description).length;
        log(`[gametdb] ${source}: ${pairs.size} games indexed, ${found} with a description`);
    }

    /** @param {string} source */
    function refreshOnce(source) {
        if (inflight.has(source)) return inflight.get(source);
        const job = refreshSource(source)
            .catch((err) => log(`[gametdb] ${source} error: ${err.message}`))
            .finally(() => inflight.delete(source));
        inflight.set(source, job);
        return job;
    }

    // Every covered source, one after the other (the background step after the startup warmup).
    async function refresh() {
        for (const source of Object.keys(sources)) await refreshOnce(source);
    }

    /**
     * The metadata of a details entry, from the index only (never the network). A key the index does not know yet → one background
     * re-index (the game was added since the last one).
     * @param {string} source @param {Record<string, any>} params
     */
    async function get(source, params) {
        const src = Object.hasOwn(sources, source) ? sources[source] : null;
        const key = src && params ? normId(src.paramKey(params), KEY_RE) : null;
        if (!key) return null;
        const index = await readIndex(source);
        if (!index || !(key in index.entries)) {
            if (!missRequested.has(`${source}:${key}`)) {
                missRequested.add(`${source}:${key}`);
                refreshOnce(source);
            }
            return null;
        }
        return index.entries[key];
    }

    /**
     * The Games panel filter: the index entries of a source's library rows (same order; null = not in the index). Never re-indexes,
     * never the network. @param {string} source @param {any[]} rows
     */
    async function peekRows(source, rows) {
        const src = Object.hasOwn(sources, source) ? sources[source] : null;
        const index = src ? await readIndex(source) : null;
        return (Array.isArray(rows) ? rows : []).map((r) => {
            const key = index && r ? normId(src.rowKey(r), KEY_RE) : null;
            return key && Object.hasOwn(index.entries, key) ? index.entries[key] : null;
        });
    }

    return { get, refresh, peekRows };
}

module.exports = {
    GAMETDB_BASE, ZIP_TTL_MS, parseGameTdbXml, parseGameBlock, indexGameTdbZip, createGameTdb, familyKey,
};
