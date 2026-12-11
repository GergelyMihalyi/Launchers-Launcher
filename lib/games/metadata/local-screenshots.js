// @ts-check
'use strict';

// The screenshots a launcher / emulator SAVED ITSELF, listed from the folders it keeps them in: `listScreenshots(dirs)` → the details'
// `{ count, thumbs, full }` (newest first) or null. Where each emulator saves and how a file names its game: emulator-screenshots.js.
// Only local files — nothing is downloaded (user decision 2026-12-04). A folder in the GAME folder (RetroArch "next to the ROM", maybe a
// sleeping NAS) is listed out of process (lib/dir-list-probe.js); never throws. Background: docs/dev/games-panel.md#details-view

const fsp = require('fs/promises');
const path = require('path');
const { entryKindAsync, isJunkEntry } = require('../../dir-browse.js');
const { listDirOutOfProcess } = require('../../dir-list-probe.js');

const IMAGE_RE = /\.(?:png|jpe?g|webp|bmp)$/i;
const SCREENSHOT_THUMBS = 3; // as many as the sidebar's screenshots row shows
const SCREENSHOT_FULL_MAX = 500; // the zoomed viewer's list (the newest first); `count` still tells the real number

/**
 * One folder to list: `match(fileName)` keeps a game's own files of a shared folder (none → every image); `subdirs` = its
 * immediate subfolders too, with the same test (PCSX2's "organize by game"); `gameFolder` = it is the ROM's own folder (listed out of
 * process, its files only).
 * @typedef {{ dir: string, match?: (fileName: string) => boolean, subdirs?: boolean, gameFolder?: boolean }} ShotDir
 */

/** @param {string} name @param {ShotDir} spec */
const wanted = (name, spec) => !isJunkEntry(name) && !name.startsWith('.') && IMAGE_RE.test(name) && (!spec.match || spec.match(name));

/** @param {ShotDir} spec @param {Map<string, number>} out */
async function collectGameFolder(spec, out) {
    const { entries } = await listDirOutOfProcess(spec.dir, 'file');
    for (const e of entries) if (wanted(e.name, spec)) out.set(path.join(spec.dir, e.name), e.mtimeMs);
}

/** @param {string} dir @param {ShotDir} spec @param {Map<string, number>} out @param {number} depth */
async function collect(dir, spec, out, depth) {
    let entries;
    try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const e of entries) {
        if (isJunkEntry(e.name) || e.name.startsWith('.')) continue;
        const kind = await entryKindAsync(dir, e);
        const filePath = path.join(dir, e.name);
        if (kind === 'dir') {
            if (depth > 0) await collect(filePath, spec, out, depth - 1);
            continue;
        }
        if (kind !== 'file' || out.has(filePath) || !wanted(e.name, spec)) continue;
        try {
            out.set(filePath, (await fsp.stat(filePath)).mtimeMs);
        } catch { /* vanished meanwhile */ }
    }
}

/**
 * The images of the given folders (a missing / unreadable one is skipped), newest first: `{ count, thumbs, full }` — `thumbs` = the
 * newest `SCREENSHOT_THUMBS`, `full` = the zoomed viewer's list (≤ `SCREENSHOT_FULL_MAX`) — or null (none).
 * @param {ShotDir[] | null | undefined} dirs
 * @returns {Promise<{ count: number, thumbs: string[], full: string[] } | null>}
 */
async function listScreenshots(dirs) {
    /** @type {Map<string, number>} */
    const found = new Map();
    for (const spec of Array.isArray(dirs) ? dirs : []) {
        if (!spec || typeof spec.dir !== 'string' || !spec.dir) continue;
        if (spec.gameFolder) await collectGameFolder(spec, found);
        else await collect(spec.dir, spec, found, spec.subdirs ? 1 : 0);
    }
    if (!found.size) return null;
    const files = [...found].sort((a, b) => b[1] - a[1]).map(([p]) => p);
    return { count: files.length, thumbs: files.slice(0, SCREENSHOT_THUMBS), full: files.slice(0, SCREENSHOT_FULL_MAX) };
}

module.exports = { listScreenshots, IMAGE_RE, SCREENSHOT_THUMBS, SCREENSHOT_FULL_MAX };
