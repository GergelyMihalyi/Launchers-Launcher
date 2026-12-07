// @ts-check
'use strict';

// Multi-disc games as ONE Games panel row (DuckStation / PCSX2 — docs/dev/launchers/README.md#multi-disc-games): an `.m3u` playlist stands
// for the discs it lists (launched as the playlist — the emulator's own "Change Disc" offers its discs), and the discs of one game in one
// folder (a known disc set, or the same file name up to a "(Disc N)" tag) collapse into one row that launches the most recently played
// disc. The row keeps the FIRST disc's id / serial / cover, so a favorite, a hidden game or the cover does not move when another disc is
// played. Pure — the library modules read the files.

const path = require('path');

/** @typedef {{ id: string, name: string, path: string, serial?: string|null, lastPlayedAt?: number|null, discs?: number }} DiscRow */

// The discs of an `.m3u` playlist as absolute paths: one entry per line, relative to the playlist's folder (a Windows `\` becomes `/`),
// `#` lines (comments / `#EXTM3U`) and blank lines skipped, duplicates once.
/** @param {string} text @param {string} m3uPath @returns {string[]} */
function parseM3u(text, m3uPath) {
    const dir = path.dirname(m3uPath);
    const out = [];
    for (const raw of String(text == null ? '' : text).replace(/^﻿/, '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const abs = path.resolve(dir, line.replace(/\\/g, '/'));
        if (!out.includes(abs)) out.push(abs);
    }
    return out;
}

// A disc tag in a file name: "(Disc 1)", "(Disc 2 of 3)", "[Disk 1]", "(CD2)", " disc 1", "_CD_2" — the word must stand alone (not the
// "cd" of "ABCD 2", not "Discworld", not the year of "Demo Disc 2003"). → { base: the name without the tag (cleaned, for the row's title), key: its compare form, disc }.
const DISC_TAG_RE = /^(.*?)[\s._-]*[([]?(?<![a-z0-9])(?:disc|disk|cd)[\s._-]*(\d{1,2})(?!\d)(?:[\s._-]*of[\s._-]*\d{1,2})?[)\]]?(.*)$/i;

/** @param {string} fileName @returns {{ base: string, key: string, disc: number } | null} */
function discTag(fileName) {
    const stem = String(fileName == null ? '' : fileName).replace(/\.[^./\\]+$/, '');
    const m = DISC_TAG_RE.exec(stem);
    if (!m) return null;
    const disc = Number(m[2]);
    const base = `${m[1]} ${m[3]}`.replace(/[_.]+/g, ' ').replace(/\s{2,}/g, ' ').replace(/\s*-\s*$/, '').trim();
    if (!disc || !base) return null;
    return { base, key: base.toLowerCase(), disc };
}

// A game title without its trailing disc tag ("Final Fantasy VII (Disc 1)" → "Final Fantasy VII").
/** @param {string} name */
function stripDiscTag(name) {
    const tag = discTag(`${name}.x`);
    return tag ? tag.base : String(name || '');
}

const playedAt = (/** @type {DiscRow} */ g) => (typeof g.lastPlayedAt === 'number' && Number.isFinite(g.lastPlayedAt) ? g.lastPlayedAt : 0);

// One row for the discs (in disc order): the first disc's fields, the given name / launch path, the latest `lastPlayedAt`, the disc count.
/** @param {DiscRow[]} members @param {{ name: string, path: string }} over @returns {DiscRow} */
function mergedRow(members, { name, path: launchPath }) {
    const last = Math.max(...members.map(playedAt));
    return { ...members[0], name, path: launchPath, lastPlayedAt: last || members[0].lastPlayedAt || null, discs: members.length };
}

/**
 * The scanned disc rows → the Games panel rows, the multi-disc games merged.
 * @param {DiscRow[]} games the scanned discs (every `.m3u` entry the library could read among them)
 * @param {Object} [opts]
 * @param {Array<{ path: string, discs: string[] }>} [opts.playlists] the `.m3u` files with their absolute disc paths (parseM3u)
 * @param {(g: DiscRow) => ({ key: string, name: string, order: number } | null)} [opts.setOf] the disc set of a row (a known set, else
 *   the file-name tag — `discTag`); null = a single-disc game. Grouped only within one folder.
 * @param {(m3uPath: string) => DiscRow} [opts.playlistRow] the row of a playlist none of whose discs was scanned
 * @returns {DiscRow[]}
 */
function mergeMultiDisc(games, { playlists = [], setOf = () => null, playlistRow } = {}) {
    const list = Array.isArray(games) ? games : [];
    const byPath = new Map(list.map((g) => [g.path, g]));
    const used = new Set();
    const out = [];

    for (const pl of playlists) {
        const members = [...new Set(pl.discs.map((p) => byPath.get(p)).filter(Boolean))].filter((g) => !used.has(g));
        if (!members.length) {
            if (playlistRow) out.push(playlistRow(pl.path));
            continue;
        }
        for (const g of members) used.add(g);
        const set = setOf(members[0]);
        const name = set ? set.name : stripDiscTag(members[0].name);
        out.push(mergedRow(members, { name, path: pl.path }));
    }

    /** @type {Map<string, Array<{ g: DiscRow, name: string, order: number }>>} */
    const groups = new Map();
    for (const g of list) {
        if (used.has(g)) continue;
        const set = setOf(g);
        if (!set) { out.push(g); continue; }
        const key = `${path.dirname(g.path)}\n${set.key}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ g, name: set.name, order: set.order });
    }
    for (const members of groups.values()) {
        if (members.length === 1) { out.push(members[0].g); continue; }
        members.sort((a, b) => a.order - b.order);
        const discs = members.map((m) => m.g);
        const latest = discs.reduce((best, g) => (playedAt(g) > playedAt(best) ? g : best), discs[0]);
        out.push(mergedRow(discs, { name: members[0].name, path: latest.path }));
    }
    return out;
}

// The disc set of a row by its FILE NAME alone (PCSX2, and DuckStation's discs outside its disc-set database): the group key is the file
// name without its disc tag; the title is the row's own (official) name without a disc tag.
/** @param {DiscRow} g */
function fileNameDiscSet(g) {
    const tag = discTag(path.basename(g.path));
    return tag ? { key: `tag:${tag.key}`, name: stripDiscTag(g.name), order: tag.disc } : null;
}

module.exports = { parseM3u, discTag, stripDiscTag, mergeMultiDisc, fileNameDiscSet };
