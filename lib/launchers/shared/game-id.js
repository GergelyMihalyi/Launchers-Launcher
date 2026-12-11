// @ts-check
'use strict';

// The game-row basics of the launcher modules' scans: the "path hash" substitute id (`p:${sha1(...).slice(0,16)}`, when the real
// title / serial / game id cannot be extracted — a module's own `<x>GameId(real, filePath, extra?)` builds on it), the file-name label
// and the list's name order.

const crypto = require('crypto');

// pathHashId(filePath) is byte-identical to the hash of the old single-argument calls (join inserts no separator for one element);
// extra (e.g. an inner zip file name) is optional.
function pathHashId(filePath, extra) {
    const key = extra ? `${filePath}|${extra}` : filePath;
    return `p:${crypto.createHash('sha1').update(key).digest('hex').slice(0, 16)}`;
}

// File-name cleanup fallback (the "no real metadata" case) — the natural pair of `pathHashId`: strips the extension (optional — Cemu
// calls it on folder names, which have none), `_`/`.` -> space, collapses double spaces, trims; an empty result falls back to the raw,
// trimmed name. Ryujinx's `ryujinxGameLabel` DELIBERATELY does not build on it — it has real extra logic (bracket/version-tag/scene-suffix
// stripping).
function cleanFilenameLabel(rawName, { stripExtension = true } = {}) {
    const raw = String(rawName == null ? '' : rawName);
    const base = stripExtension ? raw.replace(/\.[^./\\]+$/, '') : raw;
    const cleaned = base.replace(/[_.]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    return cleaned || raw.trim();
}

// The scanned list's order: by `name`, Hungarian collation, numbers by value ("Game 2" < "Game 10"), case / accent-insensitive. ONE
// collator for every list: `localeCompare(x, 'hu', …)` builds one per comparison (a 3,500-game RetroArch system: ~150 ms vs ~4 ms).
const NAME_COLLATOR = new Intl.Collator('hu', { numeric: true, sensitivity: 'base' });
/** The names' order (a sort comparator on two strings). @param {string} a @param {string} b */
const compareNames = (a, b) => NAME_COLLATOR.compare(a, b);
/** Sorts IN PLACE and returns the list. @template {{ name: string }} T @param {T[]} games @returns {T[]} */
function sortGamesByName(games) {
    return games.sort((a, b) => compareNames(a.name, b.name));
}

module.exports = { pathHashId, cleanFilenameLabel, compareNames, sortGamesByName };
