// @ts-check
'use strict';

// Which libretro-thumbnails file belongs to a RetroArch playlist item (pure): the repo's boxart names (lib/launchers/shared/
// libretro-thumb-index.js) are matched by the label, then by the ROM's own file name, then by the name without its `(…)` / `[…]` tags.
// Why: RetroArch's database labels of some systems carry a publisher tag ("1942 (Japan, USA) (Capcom)"), while the repo is named after
// the No-Intro file names ("1942 (Japan, USA) (En)") — on the machine 2,429 of 2,833 NES games had a picture only under the file name.
// Background: docs/dev/launchers/retroarch.md#thumbnail-sources

const path = require('path');
const { libretroThumbLabel } = require('./libretro-thumbs.js');
const { splitArchivePath } = require('./libretro-archive-path.js');

const TAG_RE = /\s*\([^)]*\)|\s*\[[^\]]*\]/g;
// Release kinds a picture of the full game should not be taken from — unless the ROM is such a release itself.
const ODD_RELEASE_RE = /\b(?:beta|proto|prototype|demo|sample|hack|pirate|unl|aftermarket|bootleg)\b/i;
// The order among several regional pictures when the ROM's own region has none.
const REGION_RANK = ['usa', 'world', 'europe', 'japan'];

/** The ROM's file name without extension (the member of a `<archive>.zip#<member>` path), '' when none. @param {unknown} romPath */
function romFileStem(romPath) {
    const { file, member } = splitArchivePath(romPath);
    const base = path.basename(member || file);
    return base.replace(/\.[^.]+$/, '');
}

// A name without its tags, case-folded, with RetroArch's file-name cleanup — the key of the third match step. The cleanup is on BOTH
// sides: the repo holds its No-Intro names cleaned ("Wizards _ Warriors (USA)") but its TOSEC-style names raw ("Metal Mech - Man &
// Machine (1991-03)(Jaleco)(US)").
/** @param {string} name */
function thumbShortKey(name) {
    return libretroThumbLabel(name).replace(TAG_RE, '').trim().toLowerCase();
}

/** The lower-case words of a name's `(…)` tags ("(Japan, USA) (Rev 1)" → japan, usa, rev 1). @param {string} name */
function tagWords(name) {
    const out = new Set();
    for (const m of String(name).matchAll(/\(([^)]*)\)/g)) {
        for (const w of m[1].split(',')) out.add(w.trim().toLowerCase());
    }
    return out;
}

/**
 * The lookup structure of one repo's boxart names (file names without `.png`).
 * @param {string[]} names
 * @returns {{ names: Set<string>, short: Map<string, string[]> }}
 */
function buildThumbLookup(names) {
    const short = new Map();
    for (const n of names) {
        const k = thumbShortKey(n);
        if (!k) continue;
        if (!short.has(k)) short.set(k, []);
        short.get(k).push(n);
    }
    return { names: new Set(names), short };
}

// The best of several pictures sharing a short name, for the ROM name `base`: the most shared tags (its own region / revision), no odd
// release (beta, hack …) the ROM is not, then the USA › World › Europe › Japan order, then the shortest name.
function bestCandidate(candidates, base) {
    const own = tagWords(base);
    const oddOk = ODD_RELEASE_RE.test(base);
    const score = (c) => {
        const tags = tagWords(c);
        let s = 0;
        for (const t of tags) if (own.has(t)) s += 10;
        if (!oddOk && (ODD_RELEASE_RE.test(c) || /\[[^\]]*\]/.test(c))) s -= 50;
        const rank = REGION_RANK.findIndex((r) => tags.has(r));
        if (rank >= 0) s += REGION_RANK.length - rank;
        return s;
    };
    return [...candidates].sort((a, b) => score(b) - score(a) || a.length - b.length || a.localeCompare(b))[0];
}

/**
 * The repo file name (without `.png`) of a playlist item: label → ROM file name → short name; null when the repo has no such picture.
 * @param {{ names: Set<string>, short: Map<string, string[]> }} lookup
 * @param {{ label: string, romPath?: string }} item
 * @returns {string | null}
 */
function pickThumbName(lookup, { label, romPath }) {
    const byLabel = libretroThumbLabel(label);
    if (byLabel && lookup.names.has(byLabel)) return byLabel;
    const stem = libretroThumbLabel(romFileStem(romPath));
    if (stem && lookup.names.has(stem)) return stem;
    for (const base of [stem, byLabel]) {
        const candidates = base ? lookup.short.get(thumbShortKey(base)) : null;
        if (candidates) return bestCandidate(candidates, base);
    }
    return null;
}

/**
 * Without a repo listing (the GitHub API out of reach): the names worth a blind try — the label, then the ROM's file name.
 * @param {{ label: string, romPath?: string }} item
 * @returns {string[]}
 */
function blindThumbNames({ label, romPath }) {
    const names = [libretroThumbLabel(label), libretroThumbLabel(romFileStem(romPath))].filter(Boolean);
    return [...new Set(names)];
}

module.exports = { romFileStem, thumbShortKey, buildThumbLookup, pickThumbName, blindThumbNames };
