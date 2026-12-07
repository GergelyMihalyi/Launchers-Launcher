// @ts-check
'use strict';

// Genre / developer / year / max. players (+ a description where the database has one) of the PS2 / PSP games (PCSX2, PPSSPP) from
// RetroArch's OWN content database — the platform's libretro `.rdb` (the same folders as retroarch-metadata.js), looked up by the disc
// serial (the descriptor's `metadata.rdb`: `system`, `serial(params)`, `rowSerial(row)`). Local files only — no network, no switch; no
// RetroArch databases on the machine → no data. The scan worker (`SCAN_SOURCES.rdbSerialMeta`, `indexRdbSerials`) joins the machine's own
// serials with the database — the serial's rows first, then the other versions of the same title (retroarch-metadata.js
// `joinPlaylistWithRdb`: the PS2 database keeps the genre on one region's row) — into `covers/rdb-meta/<source>.json`, rebuilt when the
// database file changed or a game is new. The details view and the Games panel filter only read that index. Under `covers/` → "Clear
// cache" drops it. Background: docs/dev/games-panel.md#filters-platform-genre-players-not-played-yet

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { parseRdb } = require('../../launchers/shared/libretro-rdb.js');
const { joinPlaylistWithRdb, retroarchRdbDirs, findRdbFile, fileSig, MAX_RDB_BYTES } = require('./retroarch-metadata.js');
const { writeFileAtomic } = require('../../fs-atomic.js');

const INDEX_VERSION = 1;

/**
 * A disc serial the way the libretro databases write it: `SLUS-20946`, `ULUS-10041` — PPSSPP's `ULUS10041` and a boot-file style
 * `SLUS_209.46` get the dash; anything else → `''`. Pure.
 * @param {unknown} s
 */
function rdbSerial(s) {
    const v = typeof s === 'string' ? s.trim().toUpperCase() : '';
    const m = /^([A-Z]{4})[-_]?(\d{3})\.?(\d{2})$/.exec(v);
    return m ? `${m[1]}-${m[2]}${m[3]}` : '';
}

/**
 * The scan worker's job: the database × the machine's serials → `{ <serial>: meta | null }`. Unreadable / too big / not a RARCHDB file →
 * `null` (the caller keeps the old index). Synchronous — runs in the worker thread.
 * @param {string} rdbPath @param {string[]} serials
 */
function indexRdbSerials(rdbPath, serials) {
    if (fs.statSync(rdbPath).size > MAX_RDB_BYTES) return null;
    const db = parseRdb(fs.readFileSync(rdbPath));
    if (!db) return null;
    const items = (Array.isArray(serials) ? serials : []).filter((s) => typeof s === 'string' && s).map((s) => ({ label: s, crc32: `${s}|serial` }));
    return joinPlaylistWithRdb(items, db.records);
}

/**
 * @param {Object} deps
 * @param {Record<string, { system: string, serial: (p: Record<string, any>) => unknown, rowSerial: (r: any) => unknown }>} deps.sources
 *   the descriptors' `metadata.rdb` blocks by emulator id
 * @param {string} deps.cacheDir `covers/rdb-meta`
 * @param {() => string} deps.configRoot RetroArch's config root (its database folders)
 * @param {(id: string) => Promise<any[]>} deps.loadRows the games-ipc source loader
 * @param {(rdbPath: string, serials: string[]) => Promise<Record<string, any> | null>} deps.runIndex the worker job
 * @param {(msg: string) => void} [deps.log]
 * @param {string} [deps.homeDir]
 * @param {string[]} [deps.installations] the flatpak installations (tests)
 */
function createRdbSerialMetadata({ sources, cacheDir, configRoot, loadRows, runIndex, log = () => {}, homeDir, installations }) {
    /** @type {Map<string, { mtimeMs: number, data: any }>} */
    const indexCache = new Map();
    /** @type {Map<string, Promise<void>>} */
    const inflight = new Map();
    const missRequested = new Set(); // ids whose unknown serial already triggered a re-index this run

    const indexPath = (id) => path.join(cacheDir, `${id}.json`);

    /** @param {string} id */
    async function readIndex(id) {
        const st = await fsp.stat(indexPath(id)).catch(() => null);
        if (!st) return null;
        const hit = indexCache.get(id);
        if (hit && hit.mtimeMs === st.mtimeMs) return hit.data;
        try {
            const data = JSON.parse(await fsp.readFile(indexPath(id), 'utf8'));
            if (!data || data.version !== INDEX_VERSION || !data.entries || typeof data.entries !== 'object') return null;
            indexCache.set(id, { mtimeMs: st.mtimeMs, data });
            return data;
        } catch {
            return null;
        }
    }

    /** One source: (re-)index when its database changed or one of its games is not in the index. Never throws. @param {string} id */
    async function refreshSource(id) {
        const src = sources[id];
        const rows = await Promise.resolve().then(() => loadRows(id)).catch(() => []);
        const serials = [...new Set((Array.isArray(rows) ? rows : []).filter(Boolean).map((r) => rdbSerial(src.rowSerial(r))).filter(Boolean))];
        if (!serials.length) return;
        const rdbPath = await findRdbFile(await retroarchRdbDirs(configRoot(), { homeDir, installations }), src.system);
        if (!rdbPath) return; // no RetroArch databases on the machine
        const rdbSig = await fileSig(rdbPath);
        const old = await readIndex(id);
        if (old && old.rdbPath === rdbPath && old.rdbSig === rdbSig && serials.every((s) => Object.hasOwn(old.entries, s))) return;
        const entries = await runIndex(rdbPath, serials);
        if (!entries) {
            log(`[rdb-meta] ${id}: unreadable database ${rdbPath}`);
            return;
        }
        await fsp.mkdir(cacheDir, { recursive: true });
        writeFileAtomic(indexPath(id), JSON.stringify({ version: INDEX_VERSION, rdbPath, rdbSig, entries }));
        const values = Object.values(entries);
        log(`[rdb-meta] ${id}: ${values.length} games indexed, ${values.filter(Boolean).length} with details`);
    }

    /** @param {string} id */
    function refreshOnce(id) {
        if (inflight.has(id)) return inflight.get(id);
        const job = refreshSource(id)
            .catch((err) => log(`[rdb-meta] ${id} error: ${err.message}`))
            .finally(() => inflight.delete(id));
        inflight.set(id, job);
        return job;
    }

    /** Every source, one after the other (the background step after the startup warmup). Never throws. */
    async function refresh() {
        for (const id of Object.keys(sources)) await refreshOnce(id);
    }

    /**
     * The details of a game (its launch params), from the index only; a serial the index does not know → one background re-index of
     * the source per run. @param {string} id @param {Record<string, any>} params
     */
    async function get(id, params) {
        const serial = sources[id] ? rdbSerial(sources[id].serial(params)) : '';
        if (!serial) return null;
        const index = await readIndex(id);
        if (index && Object.hasOwn(index.entries, serial)) return index.entries[serial];
        if (!missRequested.has(id)) {
            missRequested.add(id);
            refreshOnce(id);
        }
        return null;
    }

    /** The Games panel filter: one entry (or null) per list row, same order. Never re-indexes. @param {string} id @param {any[]} rows */
    async function peekRows(id, rows) {
        const index = sources[id] ? await readIndex(id) : null;
        return rows.map((r) => {
            const serial = index ? rdbSerial(sources[id].rowSerial(r)) : '';
            return serial && Object.hasOwn(index.entries, serial) ? index.entries[serial] : null;
        });
    }

    return { get, refresh, peekRows };
}

module.exports = { createRdbSerialMetadata, indexRdbSerials, rdbSerial };
