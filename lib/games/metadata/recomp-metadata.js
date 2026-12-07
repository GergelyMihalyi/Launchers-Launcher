// @ts-check
'use strict';

// Description / developer / genres / year + the landscape `hero` and its `logo` of the RecompLauncher games, from RecompLauncher's own on-disk
// catalog copy (`cache/pc-catalog.json`, read by lib/launchers/recomplauncher-library.js `catalogEntryFor`) — no API of our own. The text
// is English (the catalog has no other language). The hero is the store page's text-less banner, the logo the title art laid over it (the
// sidebar's selected card shows them together). Each picture: RecompLauncher's own picture cache first, else downloaded once from the
// catalog's address into `covers/recomplauncher-meta/<recompId>-<hero|logo>.<ext>` (only with the `coverDownload` switch).
// Background: docs/dev/games-panel.md#details-view

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { sanitizeCoverId } = require('../../launchers/shared/cover-cache.js');
const { imageExt } = require('../../launchers/recomplauncher-library.js');

const MAX_DESCRIPTION = 700;

/**
 * The details' text facts of a catalog entry's `facts` (recomplauncher-library.js `catalogFacts`). Pure.
 * - description: the recomp's own text; without one its one-liner + the original game's summary
 * - developer: the recomp's author (the one who made THIS port), else the original game's developer
 * - genres / year: the original game's (its `about` block comes from IGDB)
 * @param {any} facts
 */
function recompDetails(facts) {
    if (!facts || typeof facts !== 'object') return null;
    /** @type {{ description?: string, developer?: string, genres?: string[], year?: number }} */
    const out = {};
    const text = (facts.description || [facts.blurb, facts.summary].filter(Boolean).join('\n\n'))
        .replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (text) out.description = text.length > MAX_DESCRIPTION ? `${text.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…` : text;
    const developer = facts.author || facts.developer;
    if (developer) out.developer = developer;
    if (Array.isArray(facts.genres) && facts.genres.length) out.genres = facts.genres;
    const year = /^(\d{4})-/.exec(facts.released || '');
    if (year && Number(year[1]) > 1970) out.year = Number(year[1]);
    return Object.keys(out).length ? out : null;
}

/**
 * @param {Object} deps
 * @param {Record<string, { entry: (p: any) => any, cachedImage: (url: string) => string|null, key: (p: any) => string }>} deps.sources
 *   the descriptors' `metadata.recomp` blocks by source id
 * @param {string} deps.cacheDir `covers/recomplauncher-meta`
 * @param {(url: string, dest: string) => Promise<any>} deps.download the shared cover downloader (with its 7-day miss cache)
 * @param {() => boolean} deps.allowNetwork the `coverDownload` switch
 */
function createRecompMetadata({ sources, cacheDir, download, allowNetwork }) {
    /** @param {any} src @param {Record<string, any>} params @param {string} url @param {'hero'|'logo'} role */
    async function imageOf(src, params, url, role) {
        if (!/^https:\/\//.test(url || '')) return null;
        const own = src.cachedImage(url);
        if (own) return own;
        const dest = path.join(cacheDir, `${sanitizeCoverId(src.key(params))}-${role}.${imageExt(url)}`);
        if (fs.existsSync(dest)) return dest;
        if (!allowNetwork()) return null;
        await fsp.mkdir(cacheDir, { recursive: true });
        const res = await download(url, dest);
        return (res === true || (res && res.ok)) && fs.existsSync(dest) ? dest : null;
    }

    /** @param {string} id the source id @param {Record<string, any>} params */
    async function get(id, params) {
        const src = sources[id];
        const entry = src ? src.entry(params) : null;
        if (!entry) return null;
        /** @type {Record<string, any>} */
        const out = { ...recompDetails(entry.facts) };
        const hero = await imageOf(src, params, entry.hero, 'hero');
        if (hero) out.hero = hero;
        // the title art only goes with its own banner
        const logo = hero ? await imageOf(src, params, entry.logo, 'logo') : null;
        if (logo) out.logo = logo;
        return Object.keys(out).length ? out : null;
    }

    return { get };
}

module.exports = { recompDetails, createRecompMetadata };
