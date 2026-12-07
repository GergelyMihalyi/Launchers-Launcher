'use strict';

// Takes the moved ROMs' entries out of RetroArch playlists and puts them back on restore (tools/rom-dedupe). The text functions are pure
// (RetroArch's own `.lpl` JSON, 2-space indent, every other field kept); `editPlaylists` reads, saves a copy of each original into the run
// folder once, and writes atomically.

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../../lib/fs-atomic.js');

const serialize = (data) => `${JSON.stringify(data, null, 2)}\n`;

/**
 * @param {string} text the playlist
 * @param {(entryPath: string) => boolean} drop by the entry's path (`<file>` or `<archive>#<member>`)
 * @returns {{ text: string, removed: Array<{ index: number, item: any }> }}
 */
function removeEntries(text, drop) {
    const data = JSON.parse(text);
    const items = Array.isArray(data.items) ? data.items : [];
    const removed = [];
    data.items = items.filter((item, index) => {
        const gone = !!item && typeof item.path === 'string' && drop(item.path);
        if (gone) removed.push({ index, item });
        return !gone;
    });
    return { text: removed.length ? serialize(data) : text, removed };
}

/**
 * Puts entries back at their old position (an entry whose path is listed again is not doubled).
 * @param {string} text @param {Array<{ index: number, item: any }>} entries
 */
function restoreEntries(text, entries) {
    const data = JSON.parse(text);
    const items = Array.isArray(data.items) ? data.items : [];
    const have = new Set(items.map((it) => it && it.path));
    let added = 0;
    for (const e of [...entries].sort((a, b) => a.index - b.index)) {
        if (!e.item || have.has(e.item.path)) continue;
        items.splice(Math.min(e.index, items.length), 0, e.item);
        have.add(e.item.path);
        added++;
    }
    data.items = items;
    return { text: added ? serialize(data) : text, added };
}

/**
 * Applies `edit(text) → { text, … }` to each playlist; a changed one is first copied to `<backupDir>/<name>` (not overwritten), then
 * written atomically. → per playlist the edit's result.
 * @template R
 * @param {string[]} playlistFiles @param {string} backupDir @param {(text: string, file: string) => R & { text: string }} edit
 */
function editPlaylists(playlistFiles, backupDir, edit) {
    const out = new Map();
    for (const file of playlistFiles) {
        const before = fs.readFileSync(file, 'utf8');
        const res = edit(before, file);
        out.set(file, res);
        if (res.text === before) continue;
        fs.mkdirSync(backupDir, { recursive: true });
        const backup = path.join(backupDir, path.basename(file));
        if (!fs.existsSync(backup)) fs.writeFileSync(backup, before);
        writeFileAtomic(file, res.text);
    }
    return out;
}

module.exports = { removeEntries, restoreEntries, editPlaylists };
