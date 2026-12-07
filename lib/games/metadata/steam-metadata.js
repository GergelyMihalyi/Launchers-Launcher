// @ts-check
'use strict';

// Steam metadata of the game details (the sidebar layout's games view + the details overlay), in three layers:
//   1. OFFLINE, the Steam client's own caches (verified on a machine 2026-11-30):
//      - `userdata/<id>/config/librarycache/<appid>.json` — an array of `[key, { version, data }]`; `achievements.data.nAchieved/nTotal`,
//        `descriptions.data.strSnippet` (plain text), `associations.data.rgDevelopers[].strName`. Only for games whose library page was
//        opened in the client (on the machine: achievements for 42 games, a description for 1).
//      - `userdata/<id>/760/remote/<appid>/screenshots/*.jpg` (+ `thumbnails/`) — the client's screenshots (none on the test machine:
//        the layout is the documented one, tested on fixtures only).
//      - the landscape hero: `appcache/librarycache/<appid>/library_hero.jpg` (older, flat) OR `<appid>/<sha1>/library_hero.jpg` (newer
//        clients — 111 of the machine's games had ONLY this form, the flat lookup missed them). It is text-less: the client lays the
//        title art `logo.png` (transparent, same two layouts; on the machine 2026-12-04: 743 logos for 852 heroes) over it.
//   2. ONLINE (only with the `coverDownload` switch on): the public store API `appdetails` — short description, genres, release year,
//      developer, + the genre / category ids of the Games panel filter — cached on disk per appid + language (`covers/steam-store/`,
//      cleared by "Clear cache"; a miss is cached shorter). Fetched on a details view, and for every installed game by the background
//      `prefetch` after the startup warmup (one request per `STEAM_STORE_PREFETCH_GAP_MS`).
// Never throws: a missing / broken file or a failed request only leaves the field empty.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { findInSubdirs } = require('../../launchers/steam-library.js');
const { steamUserDirs } = require('../../launchers/steam-config.js');
const { writeFileAtomic } = require('../../fs-atomic.js');
const { SCREENSHOT_THUMBS, SCREENSHOT_FULL_MAX } = require('./local-screenshots.js');
const { STEAM_STORE_PREFETCH_GAP_MS } = require('../../timings.js');

const STORE_TTL_MS = 30 * 24 * 3600 * 1000;    // a fetched store entry is refreshed after 30 days
const STORE_MISS_TTL_MS = 3 * 24 * 3600 * 1000; // a failed / unknown appid is retried after 3 days
const MAX_DESCRIPTION = 700;
// The shape of the cached `data`: an older copy is refetched (with the switch on) — 2: + `genreIds` / `categories` (the filter).
const STORE_DATA_VERSION = 2;

/** @param {string} s */
function decodeHtmlEntities(s) {
    return String(s)
        .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
}

/** Store / BBCode-ish markup → plain text, clipped. @param {unknown} v */
function plainText(v) {
    if (typeof v !== 'string') return '';
    const s = decodeHtmlEntities(v.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').replace(/\[[^\]]*\]/g, ''))
        .replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    return s.length > MAX_DESCRIPTION ? `${s.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…` : s;
}

/**
 * The client's `librarycache/<appid>.json` → `{ achievements, description, developer }`. Pure.
 * @param {string} text
 */
function parseLibraryCacheJson(text) {
    const out = { achievements: null, description: '', developer: '' };
    let arr;
    try {
        arr = JSON.parse(text);
    } catch {
        return out;
    }
    if (!Array.isArray(arr)) return out;
    for (const item of arr) {
        if (!Array.isArray(item) || typeof item[0] !== 'string') continue;
        const data = item[1] && typeof item[1] === 'object' ? item[1].data : null;
        if (!data || typeof data !== 'object') continue;
        if (item[0] === 'achievements') {
            const total = Number(data.nTotal);
            const achieved = Number(data.nAchieved);
            if (Number.isFinite(total) && total > 0 && Number.isFinite(achieved)) {
                out.achievements = { achieved: Math.max(0, Math.min(total, achieved)), total };
            }
        } else if (item[0] === 'descriptions') {
            out.description = plainText(data.strSnippet);
        } else if (item[0] === 'associations') {
            const dev = Array.isArray(data.rgDevelopers) ? data.rgDevelopers.find((d) => d && typeof d.strName === 'string') : null;
            out.developer = dev ? dev.strName.trim().slice(0, 120) : '';
        }
    }
    return out;
}

/**
 * The store API `appdetails` response → `{ description, genres, year, developer, genreIds, categories }`, or null (not a success).
 * `genres` are in the answer's language (the details view shows them); the ids are stable (the filter maps them). Pure.
 * @param {string} text
 * @param {string|number} appid
 */
function parseStoreAppDetails(text, appid) {
    let j;
    try {
        j = JSON.parse(text);
    } catch {
        return null;
    }
    const entry = j && j[String(appid)];
    if (!entry || entry.success !== true || !entry.data || typeof entry.data !== 'object') return null;
    const d = entry.data;
    const genres = Array.isArray(d.genres)
        ? d.genres.map((g) => (g && typeof g.description === 'string' ? decodeHtmlEntities(g.description).trim() : '')).filter(Boolean).slice(0, 4)
        : [];
    const dateText = d.release_date && typeof d.release_date.date === 'string' ? d.release_date.date : '';
    const y = /\b(19[7-9]\d|20\d\d)\b/.exec(dateText);
    const developer = Array.isArray(d.developers) && typeof d.developers[0] === 'string' ? d.developers[0].trim().slice(0, 120) : '';
    const ids = (list) => (Array.isArray(list) ? list : []).map((x) => Number(x && x.id)).filter((n) => Number.isInteger(n) && n > 0);
    return {
        description: plainText(d.short_description), genres, year: y ? Number(y[1]) : null, developer,
        genreIds: ids(d.genres), categories: ids(d.categories),
    };
}

// The newest of the users' copies of a per-user file (several accounts on one machine: the last one used wins).
/** @param {string} steamRoot @param {string[]} rel */
async function newestUserFile(steamRoot, rel) {
    let best = null;
    for (const dir of steamUserDirs(steamRoot)) {
        const p = path.join(dir, ...rel);
        try {
            const st = await fsp.stat(p);
            if (!best || st.mtimeMs > best.mtimeMs) best = { path: p, mtimeMs: st.mtimeMs };
        } catch { /* not this user */ }
    }
    return best ? best.path : null;
}

/** The client's offline metadata of an app. @param {string} steamRoot @param {string} appid */
async function readSteamLocalMeta(steamRoot, appid) {
    const file = await newestUserFile(steamRoot, ['config', 'librarycache', `${appid}.json`]);
    if (!file) return parseLibraryCacheJson('');
    try {
        return parseLibraryCacheJson(await fsp.readFile(file, 'utf8'));
    } catch {
        return parseLibraryCacheJson('');
    }
}

/**
 * The client's screenshots of an app: `{ count, thumbs, full }` — `thumbs` = the newest `SCREENSHOT_THUMBS` (the `thumbnails/` copy when
 * there is one), `full` = the full-size originals, newest first (the sidebar's zoomed viewer) — or null (none).
 * @param {string} steamRoot @param {string} appid
 */
async function findSteamScreenshots(steamRoot, appid) {
    let best = null;
    for (const dir of steamUserDirs(steamRoot)) {
        const shots = path.join(dir, '760', 'remote', appid, 'screenshots');
        let names;
        try {
            names = (await fsp.readdir(shots)).filter((n) => /\.(jpe?g|png)$/i.test(n));
        } catch {
            continue;
        }
        if (!names.length) continue;
        const stats = await Promise.all(names.map((n) => fsp.stat(path.join(shots, n)).then((s) => ({ n, t: s.mtimeMs }), () => ({ n, t: 0 }))));
        stats.sort((a, b) => b.t - a.t);
        const thumbs = stats.slice(0, SCREENSHOT_THUMBS).map(({ n }) => {
            const thumb = path.join(shots, 'thumbnails', n);
            return fs.existsSync(thumb) ? thumb : path.join(shots, n);
        });
        const full = stats.slice(0, SCREENSHOT_FULL_MAX).map(({ n }) => path.join(shots, n));
        if (!best || names.length > best.count) best = { count: names.length, thumbs, full };
    }
    return best;
}

/** A library picture of an app (flat or hash-subfolder layout), or null. @param {string} steamRoot @param {string} appid @param {string} name */
function findLibraryAsset(steamRoot, appid, name) {
    const dir = path.join(steamRoot, 'appcache', 'librarycache', appid);
    const flat = path.join(dir, name);
    try {
        if (fs.statSync(flat).isFile()) return flat;
    } catch { /* the newer layout */ }
    return findInSubdirs(dir, [name]);
}

/** The landscape hero image, or null. @param {string} steamRoot @param {string} appid */
function findSteamHero(steamRoot, appid) {
    return findLibraryAsset(steamRoot, appid, 'library_hero.jpg');
}

/** The title art laid over the hero (transparent PNG), or null. @param {string} steamRoot @param {string} appid */
function findSteamLogo(steamRoot, appid) {
    return findLibraryAsset(steamRoot, appid, 'logo.png');
}

/**
 * The store API layer: a disk cache per appid + language; fetches only when `allowNetwork()` (the `coverDownload` switch).
 * @param {Object} o
 * @param {string} o.cacheDir
 * @param {(url: string, dest: string) => Promise<any>} o.download `lib/net.js` (truthy / `{ ok }` = success)
 * @param {() => boolean} o.allowNetwork
 * @param {() => string} o.language the UI language (`hu` / `en`)
 * @param {(msg: string) => void} [o.log]
 * @param {() => number} [o.now]
 * @param {(ms: number) => Promise<void>} [o.sleep] the prefetch's wait (tests)
 * @param {number} [o.gapMs] the prefetch's gap between two requests
 */
function createSteamStore({
    cacheDir, download, allowNetwork, language, log = () => {}, now = Date.now,
    sleep = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); }), gapMs = STEAM_STORE_PREFETCH_GAP_MS,
}) {
    const inflight = new Map();
    const langOf = () => (language() === 'hu' ? 'hungarian' : 'english');
    const fileOf = (appid, lang) => path.join(cacheDir, `${appid}-${lang}.json`);
    const readCached = (file) => fsp.readFile(file, 'utf8').then((t) => JSON.parse(t), () => null);
    // Fresh = younger than its TTL and (a hit) of the current shape.
    const isFresh = (cached) => {
        const age = cached && Number.isFinite(cached.fetchedAt) ? now() - cached.fetchedAt : Infinity;
        if (!cached || age >= (cached.data ? STORE_TTL_MS : STORE_MISS_TTL_MS)) return false;
        return !cached.data || cached.v === STORE_DATA_VERSION;
    };

    /** @param {string} appid */
    async function get(appid) {
        const lang = langOf();
        const file = fileOf(appid, lang);
        const cached = await readCached(file);
        const fresh = isFresh(cached);
        if (fresh || !allowNetwork()) return cached ? cached.data : null;
        if (inflight.has(file)) return inflight.get(file);
        const job = (async () => {
            const tmp = `${file}.download`;
            const url = `https://store.steampowered.com/api/appdetails?appids=${encodeURIComponent(appid)}&l=${lang}`;
            try {
                await fsp.mkdir(cacheDir, { recursive: true });
                const res = await download(url, tmp);
                const ok = res === true || (res && res.ok);
                if (!ok) {
                    // A transient failure keeps the old data; an answer-less miss is not cached (retry next time).
                    return cached ? cached.data : null;
                }
                const data = parseStoreAppDetails(await fsp.readFile(tmp, 'utf8'), appid);
                writeFileAtomic(file, JSON.stringify({ v: STORE_DATA_VERSION, fetchedAt: now(), data }));
                return data;
            } catch (err) {
                log(`Steam store metadata (${appid}) error: ${err.message}`);
                return cached ? cached.data : null;
            } finally {
                fsp.rm(tmp, { force: true }).catch(() => {});
                inflight.delete(file);
            }
        })();
        inflight.set(file, job);
        return job;
    }

    /**
     * The Games panel filter: the cached data of a game from the disk only (the current language's copy, else the other's — the ids are
     * the same). Never the network. @param {string} appid
     */
    async function peek(appid) {
        const langs = langOf() === 'hungarian' ? ['hungarian', 'english'] : ['english', 'hungarian'];
        for (const lang of langs) {
            const cached = await readCached(fileOf(appid, lang));
            if (cached && cached.data) return cached.data;
        }
        return null;
    }

    /**
     * Background (after the startup warmup, switch on): fetches the games whose copy is missing / stale / of an older shape, one
     * request per `gapMs`. Never throws. @param {unknown[]} appids
     */
    async function prefetch(appids) {
        let first = true;
        for (const appid of new Set(appids.map(String).filter((id) => /^\d+$/.test(id)))) {
            if (!allowNetwork()) return;
            if (isFresh(await readCached(fileOf(appid, langOf())))) continue;
            if (!first) await sleep(gapMs);
            first = false;
            await get(appid).catch(() => null);
        }
    }

    return { get, peek, prefetch };
}

module.exports = {
    parseLibraryCacheJson, parseStoreAppDetails, plainText, decodeHtmlEntities,
    readSteamLocalMeta, findSteamScreenshots, findSteamHero, findSteamLogo, createSteamStore,
    STORE_TTL_MS, STORE_MISS_TTL_MS, STORE_DATA_VERSION,
};
