// @ts-check
'use strict';

// One libretro thumbnail (boxart / in-game snap) by system + label, downloaded to a given file: RetroArch's own thumbnail server
// first, its GitHub mirror second. Background: docs/dev/launchers/retroarch.md#thumbnail-sources
//   - thumbnails.libretro.com answered 404 for every picture on 2026-12-05 (the mirror had them) — the server is tried first all
//     the same (RetroArch itself still uses it); its 404 lands in the 7-day miss cache, so after one try only the mirror is asked.
//   - The mirror is one git repo per system (`Sony - PlayStation` → `libretro-thumbnails/Sony_-_PlayStation`, branch `master`). About
//     6% of its pictures are git SYMLINKS (e.g. a multi-disc game's `(Disc 2).png` → the `(Disc 1)` / disc-less picture), and raw
//     GitHub serves a symlink as a short text file holding the target path — that target is followed once (same folder, never above
//     the repo). Whatever arrives must start like a PNG/JPEG, otherwise the file is removed.
//   - The remote name may differ from the label (`names`, picked from the repo's listing — libretro-thumb-index.js); the file is still
//     saved under the label (`dest`). A name taken from the listing is asked from the mirror only (`mirrorOnly`: the listing IS the
//     mirror's, the server would only add a 404 per game).

const fs = require('fs');
const path = require('path');

const LIBRETRO_THUMB_BASE = 'https://thumbnails.libretro.com';
const LIBRETRO_MIRROR_BASE = 'https://raw.githubusercontent.com/libretro-thumbnails';
const LIBRETRO_MIRROR_BRANCH = 'master';
const MAX_LINK_BYTES = 512; // a symlink's text body (a file name) is far below this; a real picture far above
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

// RetroArch's own file-name rule for thumbnails (the label's & * / : ` < > ? | → `_`), for the local file and both servers.
function libretroThumbLabel(label) {
    return String(label == null ? '' : label).replace(/[&*/:`<>?|]/g, '_');
}

// `<server>/<System>/<kind>/<cleaned label>.png` — `kind`: 'Named_Boxarts' (default) | 'Named_Snaps' | 'Named_Titles'.
function libretroThumbnailUrl(system, label, kind = 'Named_Boxarts') {
    const sys = encodeURIComponent(String(system == null ? '' : system));
    const name = encodeURIComponent(`${libretroThumbLabel(label)}.png`);
    return `${LIBRETRO_THUMB_BASE}/${sys}/${kind}/${name}`;
}

// A playlist whose system has no repo of its own, mapped to the repo holding its pictures (MAME 2003-Plus: the "MAME" repo — 328 of
// its 469 games there on the machine, 2026-12-06).
const LIBRETRO_REPO_ALIASES = Object.freeze({ 'MAME 2003-Plus': 'MAME' });

/** The mirror repo of a system: `Sony - PlayStation` → `Sony_-_PlayStation` (after the alias table). @param {unknown} system */
function libretroRepoName(system) {
    const sys = String(system == null ? '' : system);
    return (Object.prototype.hasOwnProperty.call(LIBRETRO_REPO_ALIASES, sys) ? LIBRETRO_REPO_ALIASES[sys] : sys).replace(/ /g, '_');
}

// The mirror's raw address of a path inside the system's repo (`Named_Boxarts/<file>.png`), each segment encoded.
function libretroMirrorUrl(system, relPath) {
    const repo = libretroRepoName(system);
    const rel = String(relPath).split('/').map(encodeURIComponent).join('/');
    return `${LIBRETRO_MIRROR_BASE}/${encodeURIComponent(repo)}/${LIBRETRO_MIRROR_BRANCH}/${rel}`;
}

/**
 * What landed in `dest`: 'image' (PNG/JPEG start), `{ link }` (a symlink body → the repo path of its target, inside the repo), or
 * null (anything else / unreadable). Never throws.
 * @param {string} dest
 * @param {string} kind the folder the requested file lives in (a symlink target is relative to it)
 * @returns {'image' | { link: string } | null}
 */
function inspectThumbnailFile(dest, kind) {
    let buf;
    try {
        const fd = fs.openSync(dest, 'r');
        try {
            buf = Buffer.alloc(MAX_LINK_BYTES + 1);
            buf = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0));
        } finally {
            fs.closeSync(fd);
        }
    } catch (err) {
        return null;
    }
    if (buf.subarray(0, 4).equals(PNG_MAGIC) || buf.subarray(0, 3).equals(JPEG_MAGIC)) return 'image';
    if (buf.length > MAX_LINK_BYTES || buf.includes(0)) return null;
    const target = buf.toString('utf8').trim();
    if (!/\.(png|jpe?g)$/i.test(target) || /[\r\n]/.test(target)) return null;
    const link = path.posix.normalize(path.posix.join(kind, target));
    if (link.startsWith('..') || path.posix.isAbsolute(link)) return null;
    return { link };
}

function removeQuietly(file) {
    try { fs.rmSync(file, { force: true }); } catch (err) { /* best effort */ }
}

// `download(url, dest)` may answer a boolean (`downloadFile`, the miss-cached `coverDownload`) or `{ ok }` (`downloadFileDetailed`).
async function downloaded(download, url, dest) {
    try {
        const res = await download(url, dest);
        return res === true || !!(res && res.ok);
    } catch (err) {
        return false;
    }
}

/**
 * Downloads one thumbnail to `dest` (the folder is created): for each remote name (`names`: repo file names without `.png`, used as
 * they are; default: the cleaned label) the libretro server, then the mirror (+ one symlink hop); `mirrorOnly` skips the server.
 * `true` only when `dest` ends up holding a picture; a non-picture download is removed. Never throws.
 * @param {{ download: (url: string, dest: string) => Promise<any>, system: string, label: string, names?: string[], mirrorOnly?: boolean,
 *   kind?: string, dest: string }} opts
 * @returns {Promise<boolean>}
 */
async function fetchLibretroThumbnail({ download, system, label, names, mirrorOnly = false, kind = 'Named_Boxarts', dest }) {
    if (typeof download !== 'function' || !system || !label || !dest) return false;
    try {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
    } catch (err) {
        return false;
    }
    const remote = Array.isArray(names) && names.length ? names : [libretroThumbLabel(label)];
    const urls = remote.flatMap((name) => [
        ...(mirrorOnly ? [] : [libretroThumbnailUrl(system, name, kind)]),
        libretroMirrorUrl(system, `${kind}/${name}.png`), // as listed: the repo's TOSEC-style names keep their `&`
    ]);
    for (const url of urls) {
        if (!(await downloaded(download, url, dest))) continue;
        const got = inspectThumbnailFile(dest, kind);
        if (got === 'image') return true;
        if (got && await downloaded(download, libretroMirrorUrl(system, got.link), dest)
            && inspectThumbnailFile(dest, kind) === 'image') return true;
        removeQuietly(dest);
    }
    return false;
}

module.exports = {
    LIBRETRO_THUMB_BASE, LIBRETRO_MIRROR_BASE, LIBRETRO_REPO_ALIASES, libretroThumbLabel, libretroRepoName, libretroThumbnailUrl,
    libretroMirrorUrl, inspectThumbnailFile,
    fetchLibretroThumbnail,
};
