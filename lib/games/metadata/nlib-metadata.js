// @ts-check
'use strict';

// Description / publisher / genres / year / max. players + the landscape banner (`hero`) of the Switch (Ryujinx) games from `api.nlib.cc` — the same
// key-less server the Ryujinx covers come from (`/nx/<titleId>` JSON, `/banner`; verified 2026-12-02: ~0.1 s per request, banner
// 1920×1080 ~0.5 MB, unknown title 404). Only with the `coverDownload` switch. The JSON is disk-cached (`covers/ryujinx-meta/<titleId>.json`,
// 30 days; prefetched in the background after the startup warmup); the banner is downloaded on the first details view of a game
// (`covers/ryujinx-meta/<titleId>/banner.jpg`), its URL BUILT from the title id, never taken from the answer. NO screenshots from here
// (user decision 2026-12-04: only the ones Ryujinx saved itself — emulator-screenshots.js). Background: docs/dev/games-panel.md#details-view

const fsp = require('fs/promises');
const fs = require('fs');
const path = require('path');
const { NLIB_API_BASE } = require('../../launchers/ryujinx-library.js');
const { writeFileAtomic } = require('../../fs-atomic.js');

const JSON_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// The shape of the cached `data`: a copy of an older version is refetched (with the switch on) — 2: + `players`.
const DATA_VERSION = 2;
const MAX_PLAYERS = 16;
const MAX_DESCRIPTION = 700;
const TITLE_ID_RE = /^[0-9A-F]{16}$/;

/** @param {unknown} v */
function normTitleId(v) {
    const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
    return TITLE_ID_RE.test(s) ? s : null;
}

/**
 * The `/nx/<titleId>` answer → `{ description?, developer?, genres?, year?, players? }`, or null (not an nlib answer). Pure.
 * @param {string} text
 */
function parseNlibJson(text) {
    let j;
    try {
        j = JSON.parse(text);
    } catch {
        return null;
    }
    if (!j || typeof j !== 'object' || typeof j.name !== 'string') return null;
    /** @type {{ description?: string, developer?: string, genres?: string[], year?: number, players?: number }} */
    const out = {};
    const desc = typeof j.description === 'string' ? j.description.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim() : '';
    if (desc) out.description = desc.length > MAX_DESCRIPTION ? `${desc.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…` : desc;
    const developer = [j.developer, j.publisher].find((x) => typeof x === 'string' && x.trim());
    if (developer) out.developer = developer.trim().slice(0, 120);
    const genres = Array.isArray(j.category) ? j.category.filter((c) => typeof c === 'string' && c && c !== 'Other').slice(0, 4) : [];
    if (genres.length) out.genres = genres;
    const year = typeof j.releaseDate === 'string' ? /^(\d{4})-/.exec(j.releaseDate) : null;
    if (year && Number(year[1]) > 1970) out.year = Number(year[1]);
    const players = j.numberOfPlayers;
    if (Number.isInteger(players) && players >= 1 && players <= MAX_PLAYERS) out.players = players;
    return out;
}

/**
 * @param {Object} deps
 * @param {string} deps.cacheDir `covers/ryujinx-meta`
 * @param {(url: string, dest: string) => Promise<any>} deps.download the shared cover downloader (with its 7-day miss cache)
 * @param {() => boolean} deps.allowNetwork the `coverDownload` switch
 * @param {(msg: string) => void} [deps.log]
 * @param {() => number} [deps.now]
 */
function createNlibMetadata({ cacheDir, download, allowNetwork, log = () => {}, now = Date.now }) {
    /** @type {Map<string, Promise<any>>} */
    const inflight = new Map();
    const ok = (res) => res === true || !!(res && res.ok);

    /** The parsed JSON (disk cache, refetched after the TTL with the switch on; a failure keeps the old). @param {string} id */
    async function info(id) {
        const file = path.join(cacheDir, `${id}.json`);
        let cached = null;
        try {
            cached = JSON.parse(await fsp.readFile(file, 'utf8'));
        } catch { /* not fetched yet */ }
        const fresh = cached && cached.v === DATA_VERSION && Number.isFinite(cached.fetchedAt) && now() - cached.fetchedAt < JSON_TTL_MS;
        if (fresh || !allowNetwork()) return cached ? cached.data : null;
        if (inflight.has(id)) return inflight.get(id);
        const job = (async () => {
            const tmp = `${file}.download`;
            try {
                await fsp.mkdir(cacheDir, { recursive: true });
                // A miss (unknown title → 404) is remembered by the shared miss cache, not here.
                if (!ok(await download(`${NLIB_API_BASE}/${id}`, tmp))) return cached ? cached.data : null;
                const data = parseNlibJson(await fsp.readFile(tmp, 'utf8'));
                if (!data) return cached ? cached.data : null;
                writeFileAtomic(file, JSON.stringify({ v: DATA_VERSION, fetchedAt: now(), data }));
                return data;
            } catch (err) {
                log(`nlib metadata (${id}) error: ${err.message}`);
                return cached ? cached.data : null;
            } finally {
                fsp.rm(tmp, { force: true }).catch(() => {});
                inflight.delete(id);
            }
        })();
        inflight.set(id, job);
        return job;
    }

    // An image of the game: on disk, or downloaded (switch on). → its path or null.
    async function image(id, name, urlPath) {
        const dest = path.join(cacheDir, id, name);
        if (fs.existsSync(dest)) return dest;
        if (!allowNetwork()) return null;
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        return ok(await download(`${NLIB_API_BASE}/${id}/${urlPath}`, dest)) && fs.existsSync(dest) ? dest : null;
    }

    /**
     * The details metadata of a Switch game (+ its banner, downloaded the first time). Never throws.
     * @param {unknown} titleId
     */
    async function get(titleId) {
        const id = normTitleId(titleId);
        if (!id) return null;
        try {
            const data = await info(id);
            if (!data) return null;
            // Only the known fields (a JSON cached by an older version also holds a `screenCount`).
            const { description, developer, genres, year, players } = data;
            /** @type {Record<string, any>} */
            const out = Object.fromEntries(Object.entries({ description, developer, genres, year, players }).filter(([, v]) => v != null));
            const hero = await image(id, 'banner.jpg', 'banner');
            if (hero) out.hero = hero;
            return Object.keys(out).length ? out : null;
        } catch (err) {
            log(`nlib metadata (${id}) error: ${err.message}`);
            return null;
        }
    }

    /** Background: the JSON of the given games, one after the other (no images). Never throws. @param {unknown[]} titleIds */
    async function prefetch(titleIds) {
        if (!allowNetwork()) return;
        for (const id of new Set(titleIds.map(normTitleId).filter(Boolean))) {
            await info(id).catch(() => null);
        }
    }

    /** The Games panel filter: the cached data of a game, from the disk only (whatever its age). Never throws. @param {unknown} titleId */
    async function peek(titleId) {
        const id = normTitleId(titleId);
        if (!id) return null;
        try {
            const cached = JSON.parse(await fsp.readFile(path.join(cacheDir, `${id}.json`), 'utf8'));
            return cached && cached.data && typeof cached.data === 'object' ? cached.data : null;
        } catch {
            return null;
        }
    }

    return { get, prefetch, peek };
}

module.exports = { createNlibMetadata, parseNlibJson, JSON_TTL_MS, DATA_VERSION };
