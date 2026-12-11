// @ts-check
'use strict';

// The boxart listing of one libretro-thumbnails repo (one GitHub API request per system, kept 30 days on disk) and the remote names
// worth downloading for a playlist item: the listing's matching file (libretro-thumb-match.js) or, without a listing, a blind try by
// label and ROM file name. Background: docs/dev/launchers/retroarch.md#thumbnail-sources
//   - `GET api.github.com/repos/libretro-thumbnails/<repo>/git/trees/master:Named_Boxarts` lists one folder (NES: 13,896 files, 4.3 MB,
//     not truncated — 2026-12-06). Without a `User-Agent` GitHub answers 403; unauthenticated it allows 60 requests an hour, so a failed
//     request (403 / 429 / network) is not repeated for `RETRY_MS`, and only the names + sizes are stored (`<repo>.json`, ~1 MB for NES).
//   - 404 = the repo (or its boxart folder) does not exist: stored as an empty listing — nothing is downloaded for that system.
//   - The folder is under `covers/` (rebuildable, emptied by Settings → System → "Clear cache"), but it holds no pictures.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { dataHome } = require('../../xdg.js');
const { writeFileAtomic } = require('../../fs-atomic.js');
const { readJson } = require('../../fs-read.js');
const { LIBRETRO_INDEX_TIMEOUT_MS } = require('../../timings.js');
const { libretroRepoName } = require('./libretro-thumbs.js');
const { buildThumbLookup, pickThumbName, blindThumbNames } = require('./libretro-thumb-match.js');

const API_BASE = 'https://api.github.com/repos/libretro-thumbnails';
const TREE_REF = 'master:Named_Boxarts';
const API_HEADERS = Object.freeze({ 'User-Agent': 'launchers-launcher', Accept: 'application/vnd.github+json' });
const MAX_LISTING_BYTES = 32 * 1024 * 1024;
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RETRY_MS = 15 * 60 * 1000;
const FORMAT = 1;

function defaultLibretroIndexDir() {
    return path.join(dataHome(), 'launchers-launcher', 'covers', 'libretro-index');
}

/** The tree API's `tree` → the `.png` names (without extension) + sizes (a symlink's size is its target path's length). Pure. */
function parseTreeListing(text) {
    const data = JSON.parse(text);
    const names = [];
    const sizes = [];
    for (const e of Array.isArray(data && data.tree) ? data.tree : []) {
        if (!e || e.type !== 'blob' || typeof e.path !== 'string' || !e.path.endsWith('.png') || e.path.includes('/')) continue;
        names.push(e.path.slice(0, -4));
        sizes.push(e.mode === '120000' ? 0 : Number(e.size) || 0);
    }
    return { names, sizes, truncated: !!(data && data.truncated) };
}

/** A stored listing as it was written, or null (missing / foreign / broken). */
function validListing(data) {
    if (!data || data.v !== FORMAT || !Number.isFinite(data.fetchedAt)) return null;
    const { names, sizes } = data;
    if (!Array.isArray(names) || !Array.isArray(sizes) || names.length !== sizes.length) return null;
    if (!names.every((n) => typeof n === 'string')) return null;
    return data;
}

/**
 * @param {{ download: (url: string, dest: string, opts?: object) => Promise<{ ok: boolean, status: number }>, dir?: string,
 *   log?: (msg: string) => void, now?: () => number }} deps
 */
function createLibretroThumbIndex({ download, dir = defaultLibretroIndexDir(), log = () => {}, now = Date.now }) {
    /** @type {Map<string, { fetchedAt: number, lookup: ReturnType<typeof buildThumbLookup>, sizes: Map<string, number> }>} */
    const memory = new Map();
    /** @type {Map<string, Promise<any>>} */
    const inFlight = new Map();
    /** @type {Map<string, number>} */
    const failedAt = new Map();

    const fileOf = (repo) => path.join(dir, `${repo.replace(/[^A-Za-z0-9_.-]/g, '_')}.json`);
    const fresh = (fetchedAt) => now() - fetchedAt < TTL_MS;

    function remember(repo, { fetchedAt, names, sizes }) {
        const entry = { fetchedAt, lookup: buildThumbLookup(names), sizes: new Map(names.map((n, i) => [n, sizes[i]])) };
        memory.set(repo, entry);
        return entry;
    }

    async function readStored(repo) {
        return validListing(await readJson(fileOf(repo)));
    }

    async function fetchListing(repo) {
        const tmp = `${fileOf(repo)}.tree-${process.pid}.tmp`;
        const url = `${API_BASE}/${encodeURIComponent(repo)}/git/trees/${TREE_REF}`;
        try {
            const res = await download(url, tmp, { headers: API_HEADERS, timeoutMs: LIBRETRO_INDEX_TIMEOUT_MS, maxBytes: MAX_LISTING_BYTES });
            if (!res || (!res.ok && res.status !== 404)) {
                failedAt.set(repo, now());
                log(`[covers] libretro-thumbnails listing of ${repo} not available (HTTP ${res ? res.status : 0}) — blind name tries`);
                return null;
            }
            const listing = res.ok ? parseTreeListing(await fsp.readFile(tmp, 'utf8')) : { names: [], sizes: [], truncated: false };
            if (listing.truncated) log(`[covers] libretro-thumbnails listing of ${repo} is truncated (${listing.names.length} names)`);
            const stored = { v: FORMAT, fetchedAt: now(), names: listing.names, sizes: listing.sizes };
            await writeFileAtomic(fileOf(repo), JSON.stringify(stored));
            log(`[covers] libretro-thumbnails listing of ${repo}: ${listing.names.length} boxarts`);
            return stored;
        } catch (err) {
            failedAt.set(repo, now());
            log(`[covers] libretro-thumbnails listing of ${repo} failed: ${err.message}`);
            return null;
        } finally {
            await fsp.unlink(tmp).catch(() => {}); // awaited: the folder holds only the listings once the lookup settles
        }
    }

    async function load(repo) {
        const stored = await readStored(repo);
        if (stored && fresh(stored.fetchedAt)) return remember(repo, stored);
        const failed = failedAt.get(repo);
        if (failed != null && now() - failed < RETRY_MS) return stored ? remember(repo, stored) : null;
        const fetched = await fetchListing(repo);
        if (fetched) return remember(repo, fetched);
        return stored ? remember(repo, stored) : null; // an old listing beats a blind try
    }

    /**
     * The system's listing (the repo after the alias table), or null when it is not known (the API out of reach). Never throws.
     * @param {string} system
     */
    function lookup(system) {
        const repo = libretroRepoName(system);
        const hit = memory.get(repo);
        const failed = failedAt.get(repo);
        // A stale listing whose refresh failed lately is served from memory too: not re-read and re-indexed per cover.
        if (hit && (fresh(hit.fetchedAt) || (failed != null && now() - failed < RETRY_MS))) return Promise.resolve(hit);
        if (!inFlight.has(repo)) {
            inFlight.set(repo, load(repo).catch(() => null).finally(() => inFlight.delete(repo)));
        }
        return /** @type {Promise<any>} */ (inFlight.get(repo));
    }

    /**
     * The remote names to try for a playlist item: the listing's match (mirror only), nothing when the listing has none, or the blind
     * label / file-name tries without a listing.
     * @param {string} system
     * @param {{ label: string, romPath?: string }} item
     * @returns {Promise<{ names: string[], mirrorOnly: boolean } | null>}
     */
    async function namesFor(system, item) {
        const idx = await lookup(system);
        if (!idx) return { names: blindThumbNames(item), mirrorOnly: false };
        const name = pickThumbName(idx.lookup, item);
        return name ? { names: [name], mirrorOnly: true } : null;
    }

    return { lookup, namesFor };
}

module.exports = { createLibretroThumbIndex, parseTreeListing, defaultLibretroIndexDir, LIBRETRO_INDEX_TTL_MS: TTL_MS };
