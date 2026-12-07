// @ts-check
'use strict';

// The launcher modules' own cover cache: `~/.local/share/launchers-launcher/covers/<launcherId>/<id>.<ext>` — the folder / path /
// resolve / atomic write, the network download of the visible entries' missing covers, and the two bundled per launcher in a
// `createCoverStore(launcherId, ext)` (an emulator library's `<x>CoverPath` / `resolve<X>Cover` / `ensure<X>Covers` come from it).

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../../fs-atomic.js');
const { dataHome } = require('../../xdg.js');

function coverCacheDir(launcherId) {
    return path.join(dataHome(), 'launchers-launcher', 'covers', launcherId);
}

// For some callers (dolphin/duckstation/melonds) `id` comes from a RAW disc-image/ROM header field (Game ID / serial / gamecode) — a
// crafted (broken/manipulated) disc image could in theory put any byte sequence here (e.g. `../../something`), which without a charset
// check could write a file OUTSIDE the cache folder. Every real ID (hex title id, PCSX2 "SCUS-97472" serial etc.) consists purely of
// `[A-Za-z0-9_-]` — everything else is replaced with `_`, which never lets a path separator/`..` through, so the result is guaranteed to
// stay UNDER `coverCacheDir(launcherId)`.
function sanitizeCoverId(id) {
    return String(id).replace(/[^A-Za-z0-9_-]/g, '_');
}

function coverPath(launcherId, id, ext) {
    return path.join(coverCacheDir(launcherId), `${sanitizeCoverId(id)}.${ext}`);
}

// Only returns a cache file ALREADY on disk (self-healing) — never throws, never goes to the network.
function resolveCachedCover(launcherId, id, ext) {
    if (!id) return null;
    try {
        const p = coverPath(launcherId, id, ext);
        return fs.existsSync(p) ? p : null;
    } catch (err) {
        return null;
    }
}

// Atomic (mkdir + temp file + rename) write into the launcher's own cache folder — for LOCALLY decoded (not downloaded) covers (Cemu
// TGA->PNG, melonDS NDS icon, PPSSPP embedded ICON0.PNG). Never throws.
function writeCoverAtomic(destPath, buffer) {
    try {
        writeFileAtomic(destPath, buffer);
        return destPath;
    } catch (err) {
        return null;
    }
}

// Shared network cover download core (ryujinx/pcsx2/dolphin/duckstation `ensure*Covers` + retroarch `ensureRecentThumbnails`): if there
// is no `entry.cover` and the key is present → self-healing disk check → otherwise `download(url, dest)`. ONLY for visible (recently
// played / favorite) entries. `download` is injected (the caller passes `downloadFile` of `lib/net.js`). Best effort — does not throw, sets
// `entry.cover` IN PLACE; returns the number of downloads. Callers keep their own `ensureXCovers` exports. `fetch(entry, dest)` instead
// of `buildUrl`: the caller's own multi-step download (the libretro server + its mirror, shared/libretro-thumbs.js).
/**
 * @template {{ cover?: string|null }} T
 * @param {T[]} entries
 * @param {{
 *   hasKey: (entry: T) => boolean,
 *   destPath: (entry: T) => string,
 *   buildUrl?: (entry: T) => string,
 *   fetch?: (entry: T, destPath: string) => Promise<boolean>,
 *   logKey: (entry: T) => string,
 *   logLabel: string,
 *   download?: (url: string, destPath: string) => Promise<boolean>,
 *   log?: import('../../types.js').Logger,
 * }} opts
 */
async function ensureCoversForEntries(entries, {
    hasKey, destPath, buildUrl, fetch, logKey, logLabel, download, log = () => {},
}) {
    if (typeof download !== 'function' || !Array.isArray(entries)) return 0;
    let downloaded = 0;
    for (const entry of entries) {
        if (!entry || entry.cover || !hasKey(entry)) continue;
        const dest = destPath(entry);
        try {
            if (fs.existsSync(dest)) {
                entry.cover = dest;
                continue;
            }
        } catch (err) { /* continue with the download */ }
        try {
            const ok = fetch ? await fetch(entry, dest) : await download(buildUrl(entry), dest);
            if (ok) {
                entry.cover = dest;
                downloaded += 1;
            }
        } catch (err) {
            log(`${logLabel} cover download error (${logKey(entry)}): ${err.message}`);
        }
    }
    return downloaded;
}

/**
 * One launcher's cover store:
 *   path(key)          where the cover of `key` goes
 *   resolve(key)       the cover ALREADY on disk, or null — no network, never throws
 *   local(key, produce) a cover made LOCALLY from the game itself (an icon decoded / extracted): the one on disk, else `produce()`'s
 *                      bytes written atomically; no key / no bytes / a throwing `produce` → null. Synchronous — every scanned row.
 *   downloader(spec)   → an `ensure<X>Covers(entries, { download, log, … })` downloading the missing covers of the VISIBLE entries
 *                      (recently played / favorites / the Games panel's focus window — never the whole library) by `params[keyField]`,
 *                      from `url(key)` or the caller's own `fetch(entry, dest, opts)` (`opts` = the call's options); `needsName`: an
 *                      entry without `name` is skipped (a name-based fetch)
 * @param {string} launcherId @param {string} ext
 */
function createCoverStore(launcherId, ext) {
    /** @param {string} key */
    const storePath = (key) => coverPath(launcherId, key, ext);
    /** @param {string} key */
    const resolve = (key) => resolveCachedCover(launcherId, key, ext);
    /** @param {string | null | undefined} key @param {() => Buffer | null | undefined} produce */
    const local = (key, produce) => {
        if (!key) return null;
        const existing = resolve(key);
        if (existing) return existing;
        let buf;
        try { buf = produce(); } catch (err) { return null; }
        return buf && buf.length ? writeCoverAtomic(storePath(key), buf) : null;
    };
    /**
     * @param {{ keyField: string, label: string, url?: (key: string) => string,
     *   fetch?: (entry: any, dest: string, opts: any) => Promise<boolean>, needsName?: boolean }} spec
     */
    const downloader = ({ keyField, label, url, fetch, needsName = false }) =>
        /** @param {any[]} entries @param {{ download?: (url: string, destPath: string) => Promise<boolean>,
         *   log?: import('../../types.js').Logger, [opt: string]: any }} [opts] */
        async (entries, opts = {}) => ensureCoversForEntries(entries, {
            hasKey: (e) => !!(e && e.params && e.params[keyField] && (!needsName || e.name)),
            destPath: (e) => storePath(e.params[keyField]),
            buildUrl: url && ((e) => url(e.params[keyField])),
            fetch: fetch && ((e, dest) => fetch(e, dest, opts)),
            logKey: (e) => e.params[keyField],
            logLabel: label,
            download: opts.download,
            log: opts.log,
        });
    return { path: storePath, resolve, local, downloader };
}

module.exports = {
    coverCacheDir, coverPath, resolveCachedCover, writeCoverAtomic, sanitizeCoverId,
    ensureCoversForEntries, createCoverStore,
};
