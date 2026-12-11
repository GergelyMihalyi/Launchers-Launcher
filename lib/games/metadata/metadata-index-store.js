// @ts-check
'use strict';

// The on-disk index of a metadata provider that is built by the scan worker (gametdb-, rdb-serial-, retroarch-metadata.js): one
// `<cacheDir>/<key>.json` per source / system (`{ version, …signature fields, entries }`), read through an mtime-checked memory copy,
// rebuilt one job per key at a time, and re-indexed at most once per run for a lookup the index does not know. Background:
// docs/dev/games-panel.md#details-view

const fsp = require('fs/promises');
const path = require('path');
const { writeFileAtomic } = require('../../fs-atomic.js');
const { readJson } = require('../../fs-read.js');
const { createSingleFlight } = require('../../single-flight.js');

/**
 * @param {Object} o
 * @param {string} o.cacheDir
 * @param {number} o.version the index format; a file of another version reads as missing (→ rebuilt)
 * @param {string} o.tag the log prefix (`gametdb`, `rdb-meta`, …)
 * @param {(key: string) => Promise<void>} o.rebuild (re-)indexes one key when its inputs changed; `write` stores the result
 * @param {(msg: string) => void} [o.log]
 */
function createMetadataIndexStore({ cacheDir, version, tag, rebuild, log = () => {} }) {
    /** @type {Map<string, { mtimeMs: number, data: any }>} every index read, by its file's mtime */
    const memory = new Map();
    const flights = createSingleFlight();
    const missRequested = new Set(); // lookups that already triggered a re-index this run
    const fileOf = (key) => path.join(cacheDir, `${key}.json`);

    /** The index of a key (`{ version, …, entries }`), or null (missing / unreadable / another version). @param {string} key */
    async function read(key) {
        const st = await fsp.stat(fileOf(key)).catch(() => null);
        if (!st) return null;
        const hit = memory.get(key);
        if (hit && hit.mtimeMs === st.mtimeMs) return hit.data;
        const data = await readJson(fileOf(key));
        if (!data || data.version !== version || !data.entries || typeof data.entries !== 'object') return null;
        memory.set(key, { mtimeMs: st.mtimeMs, data });
        return data;
    }

    /** Stores a rebuilt index + logs its counts. @param {string} key @param {{ entries: Record<string, any> } & Record<string, any>} fields */
    async function write(key, fields) {
        await fsp.mkdir(cacheDir, { recursive: true });
        writeFileAtomic(fileOf(key), JSON.stringify({ version, ...fields }));
        const values = Object.values(fields.entries);
        log(`[${tag}] ${key}: ${values.length} games indexed, ${values.filter(Boolean).length} with details`);
    }

    /** One rebuild of a key at a time. Never rejects. @param {string} key */
    function refreshOnce(key) {
        return flights.run(key, () => rebuild(key).catch((err) => log(`[${tag}] ${key} error: ${err.message}`)));
    }

    /** A lookup the index does not know: one background re-index of the key per `missKey` per run. @param {string} key @param {string} [missKey] */
    function missed(key, missKey = key) {
        if (missRequested.has(missKey)) return;
        missRequested.add(missKey);
        refreshOnce(key);
    }

    return { read, write, refreshOnce, missed };
}

module.exports = { createMetadataIndexStore };
