// @ts-check
'use strict';

// The disk cache of a per-game JSON answer of a key-less web API (nlib-, steam-metadata.js): one `{ v, fetchedAt, data }` file per game,
// refetched — only when the network is allowed — once older than its TTL or of an older shape; one download per file at a time; a failed
// download or an unusable answer keeps the old data. Background: docs/dev/games-panel.md#details-view

const fsp = require('fs/promises');
const path = require('path');
const { writeFileAtomic } = require('../../fs-atomic.js');
const { createSingleFlight } = require('../../single-flight.js');

/**
 * @param {Object} o
 * @param {number} o.version the shape of `data`: a hit of another version is stale
 * @param {(data: any) => number} o.ttlMs the age after which a copy is refetched (a hit and a stored miss may differ)
 * @param {(url: string, dest: string) => Promise<any>} o.download `lib/net.js` (truthy / `{ ok }` = success)
 * @param {() => boolean} o.allowNetwork the `coverDownload` switch
 * @param {string} o.label the log name (`nlib metadata`)
 * @param {boolean} [o.storeMisses] an answer that parses to null is stored as a miss (else the old data stays and the next call retries)
 * @param {(msg: string) => void} [o.log]
 * @param {() => number} [o.now]
 */
function createRemoteJsonCache({ version, ttlMs, download, allowNetwork, label, storeMisses = false, log = () => {}, now = Date.now }) {
    const flights = createSingleFlight();

    /** The cached copy (`{ v, fetchedAt, data }`), or null. @param {string} file @returns {Promise<any>} */
    const read = (file) => fsp.readFile(file, 'utf8').then((t) => JSON.parse(t), () => null);

    /** Younger than its TTL and (a hit) of the current shape. @param {any} cached */
    function isFresh(cached) {
        if (!cached || !Number.isFinite(cached.fetchedAt) || now() - cached.fetchedAt >= ttlMs(cached.data)) return false;
        return cached.data == null || cached.v === version;
    }

    /**
     * The data of a game: the fresh copy, else (network allowed) a new download. Never rejects.
     * @param {{ file: string, url: string, parse: (text: string) => any, id: string }} o `parse`: the answer → data, or null (the log: `id`)
     */
    async function get({ file, url, parse, id }) {
        const cached = await read(file);
        const old = cached ? cached.data : null;
        if (isFresh(cached) || !allowNetwork()) return old;
        return flights.run(file, async () => {
            const tmp = `${file}.download`;
            try {
                await fsp.mkdir(path.dirname(file), { recursive: true });
                const res = await download(url, tmp);
                // A transient failure keeps the old data; an answer-less miss (a 404) is not stored — the shared miss cache remembers it.
                if (!(res === true || (res && res.ok))) return old;
                const data = parse(await fsp.readFile(tmp, 'utf8'));
                if (data == null && !storeMisses) return old;
                writeFileAtomic(file, JSON.stringify({ v: version, fetchedAt: now(), data }));
                return data;
            } catch (err) {
                log(`${label} (${id}) error: ${err.message}`);
                return old;
            } finally {
                fsp.rm(tmp, { force: true }).catch(() => {});
            }
        });
    }

    return { get, read, isFresh };
}

module.exports = { createRemoteJsonCache };
