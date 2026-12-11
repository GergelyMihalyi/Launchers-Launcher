// @ts-check
'use strict';

// Genre / developer / year / max. players of the DuckStation games from DuckStation's OWN game database — the `metadata:` block of the
// serial's entry in its `gamedb.yaml` (the descriptor's `metadata.psGameDb`: `file()`, `serial(params)`, `rowSerial(row)`). Local, always
// there with DuckStation (its names and covers come from the same file); no network, no switch. The ~5 MB text is read once (again only
// when the file changed — a DuckStation update) and indexed by its top-level keys in one pass (ps-game-db.js `gameDbOffsets`, ~10 ms), so
// a lookup is a slice; unused for `PS_GAMEDB_IDLE_DROP_MS` it is dropped (the details view and the filter use it in bursts).
// Background: docs/dev/games-panel.md#filters-platform-genre-players-not-played-yet

const fsp = require('fs/promises');
const { gameDbOffsets, gameDbBlockAt, parseGameDbMetadata } = require('../../launchers/shared/ps-game-db.js');
const { PS_GAMEDB_IDLE_DROP_MS } = require('../../timings.js');

const MAX_GAMEDB_BYTES = 64 * 1024 * 1024; // today ~5 MB

/**
 * @param {Object} deps
 * @param {Record<string, { file: () => string|null, serial: (p: Record<string, any>) => unknown, rowSerial: (r: any) => unknown }>} deps.sources
 *   the descriptors' `metadata.psGameDb` blocks by emulator id
 * @param {number} [deps.idleDropMs] tests
 */
function createPsGameDbMetadata({ sources, idleDropMs = PS_GAMEDB_IDLE_DROP_MS }) {
    /** @type {Map<string, { sig: string, text: string, offsets: Map<string, number> }>} file → its text + key index */
    const loaded = new Map();
    /** @type {ReturnType<typeof setTimeout>|null} */
    let dropTimer = null;

    // Every use pushes the drop back; unused for `idleDropMs` the texts go (the next use reads them again).
    function keepForNow() {
        if (dropTimer) clearTimeout(dropTimer);
        dropTimer = setTimeout(() => { dropTimer = null; loaded.clear(); }, idleDropMs);
        if (typeof dropTimer.unref === 'function') dropTimer.unref();
    }

    /** The database of a source (re-read when its size / mtime changed), or null. @param {string} id */
    async function database(id) {
        const file = sources[id] ? sources[id].file() : null;
        if (!file) return null;
        keepForNow();
        const st = await fsp.stat(file).catch(() => null);
        if (!st || !st.isFile() || st.size > MAX_GAMEDB_BYTES) return null;
        const sig = `${st.size}:${Math.round(st.mtimeMs)}`;
        const hit = loaded.get(file);
        if (hit && hit.sig === sig) return hit;
        const text = await fsp.readFile(file, 'utf8').catch(() => '');
        if (!text) return null;
        const db = { sig, text, offsets: gameDbOffsets(text) };
        loaded.set(file, db);
        return db;
    }

    /** @param {{ text: string, offsets: Map<string, number> }} db @param {unknown} serial */
    function metaOf(db, serial) {
        const key = typeof serial === 'string' ? serial.trim().toUpperCase() : '';
        const start = key ? db.offsets.get(key) : undefined;
        if (start === undefined) return null;
        const meta = parseGameDbMetadata(gameDbBlockAt(db.text, start));
        return Object.keys(meta).length ? meta : null;
    }

    /** The details of a game (its launch params). Never throws. @param {string} id @param {Record<string, any>} params */
    async function get(id, params) {
        const db = await database(id).catch(() => null);
        return db ? metaOf(db, sources[id].serial(params)) : null;
    }

    /** The Games panel filter: one entry (or null) per list row, same order. Never throws. @param {string} id @param {any[]} rows */
    async function peekRows(id, rows) {
        const db = await database(id).catch(() => null);
        return rows.map((r) => (db ? metaOf(db, sources[id].rowSerial(r)) : null));
    }

    return { get, peekRows };
}

module.exports = { createPsGameDbMetadata };
