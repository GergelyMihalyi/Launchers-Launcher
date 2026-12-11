// @ts-check
'use strict';

// Finds a Switch ROM's title ID WITHOUT decryption (the "zero crypto" principle), from the first source that has it: a
// `[XXXXXXXXXXXXXXXX]` in the file / folder name, the "Title ID" line of a scene `.nfo`/`.txt` next to the ROM (or one folder up, named
// like the ROM), the plain file table of an NSP / NSZ (a ticket named by the rights ID, or the `.cnmt.xml`), and last a name match
// against Ryujinx's own title list (the caller passes it). Details: docs/dev/launchers/ryujinx.md#title-id

const fs = require('fs');
const path = require('path');
const { readAt } = require('../fs-read.js');

// A 16-hex-digit title ID in `[...]` in the file/folder name (own dump / nxdumptool convention).
const BRACKET_TITLE_ID_RE = /\[([0-9A-Fa-f]{16})\]/;
function extractTitleIdFromName(name) {
    const m = BRACKET_TITLE_ID_RE.exec(String(name == null ? '' : name));
    return m ? m[1].toUpperCase() : null;
}

// --- Scene NFO ---

// The title ID line of scene-release NFOs, seen on the machine: "Title ID : …", dot-padded "Title ID..............: …",
// "Title.ID......: …" (VENOM), German "Titel ID.......: …" (LiGHTFORCE), boxed "Game ID ……… ¦ …… ¦ …" (BigBlueBox). A Switch
// application ID always starts with `01`, which keeps a hash / CRC column of the same line out.
const LINE_TITLE_ID_RE = /\b(?:title|titel|game)[\s._-]*id\b.{0,60}?\b(01[0-9A-Fa-f]{14})\b/i;
// The plain "Title :" line (NOT "Title ID :" — `title` must be followed directly by `[.\s]*:`, and in "Title ID :" the word "ID"
// breaks that match, so no separate exclusion is needed). `[^|]+` stops at the right border ("|") of ASCII-boxed NFOs.
const LINE_TITLE_RE = /\btitle[.\s]*:\s*([^|]+)/i;
const SIDECAR_MAX_BYTES = 20000;

function readSidecarText(filePath) {
    try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile() || stat.size > SIDECAR_MAX_BYTES) return null;
        // ASCII-art NFOs are often not UTF-8 — `latin1` is enough for the title search (non-ASCII characters may get garbled, but the
        // "Title (ID) :" fields stay ASCII).
        return fs.readFileSync(filePath, 'latin1');
    } catch (err) {
        return null;
    }
}

// The title ID / official title found first among the `.nfo`/`.txt` files of `dir` (combined across files if one only gives one of
// them). `stem` → only the files named like that (the ROM's name without extension). Never throws.
function findSidecarInfo(dir, stem = null) {
    let titleId = null;
    let title = null;
    let entries;
    try {
        entries = fs.readdirSync(dir);
    } catch (err) {
        return { titleId, title };
    }
    for (const name of entries) {
        if (titleId && title) break;
        if (!/\.(nfo|txt)$/i.test(name)) continue;
        if (stem && name.replace(/\.[^.]+$/, '').toLowerCase() !== stem.toLowerCase()) continue;
        const text = readSidecarText(path.join(dir, name));
        if (!text) continue;
        for (const line of text.split(/\r?\n/)) {
            if (!titleId) {
                const m = LINE_TITLE_ID_RE.exec(line);
                if (m) titleId = m[1].toUpperCase();
            }
            if (!title) {
                const m = LINE_TITLE_RE.exec(line);
                if (m) title = m[1].trim();
            }
            if (titleId && title) break;
        }
    }
    return { titleId, title };
}

// --- NSP / NSZ: the PFS0 file table (never encrypted) ---
// Header: `PFS0`, u32 file count, u32 name-table size, u32 reserved; then 24 bytes per file (u64 data offset, u64 size, u32 name
// offset, u32 reserved), then the NUL-terminated names; the file data starts right after. Only this header and at most the small
// `.cnmt.xml` are read — never the multi-GB file (it may sit on NFS).

const PFS0_MAX_FILES = 1000;
const PFS0_HEADER_MAX = 64 * 1024;
const CNMT_XML_MAX = 64 * 1024;

/**
 * The file table from the first bytes of a PFS0 container — `null` if it is not one or `buf` is too short for the whole table.
 * @param {Buffer} buf
 * @returns {{ files: Array<{ name: string, offset: number, size: number }>, dataStart: number } | null}
 */
function parsePfs0FileTable(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 16 || buf.toString('latin1', 0, 4) !== 'PFS0') return null;
    const count = buf.readUInt32LE(4);
    const namesSize = buf.readUInt32LE(8);
    const namesStart = 16 + 24 * count;
    const dataStart = namesStart + namesSize;
    if (count > PFS0_MAX_FILES || dataStart > buf.length) return null;
    const files = [];
    for (let i = 0; i < count; i++) {
        const at = 16 + 24 * i;
        const nameAt = namesStart + buf.readUInt32LE(at + 16);
        if (nameAt >= dataStart) return null;
        const end = buf.indexOf(0, nameAt);
        const name = buf.toString('utf8', nameAt, end < 0 || end > dataStart ? dataStart : end);
        files.push({ name, offset: Number(buf.readBigUInt64LE(at)), size: Number(buf.readBigUInt64LE(at + 8)) });
    }
    return { files, dataStart };
}

// An application's ID ends in `000` (its update: `800`, a DLC: another value) — the base game's ticket wins in a bundled NSP.
const isApplicationId = (id) => /^01[0-9A-F]{11}000$/.test(id);

// The ticket's file name is the rights ID: the title ID + 16 more hex digits (`01001520000220000000000000000000.tik`).
function titleIdFromTicketNames(names) {
    const ids = names.map((n) => /^([0-9A-Fa-f]{16})[0-9A-Fa-f]{16}\.tik$/.exec(n)).filter(Boolean).map((m) => m[1].toUpperCase());
    return ids.find(isApplicationId) || null;
}

// `<ContentMeta><Type>Application</Type><Id>0x01009b90006dc000</Id>…` — only an Application (a Patch / AddOnContent is not a game).
function titleIdFromCnmtXml(text) {
    const s = String(text == null ? '' : text);
    const type = /<Type>\s*([A-Za-z]+)\s*<\/Type>/.exec(s);
    const id = /<Id>\s*0x([0-9A-Fa-f]{16})\s*<\/Id>/.exec(s);
    if (!type || type[1] !== 'Application' || !id) return null;
    const titleId = id[1].toUpperCase();
    return isApplicationId(titleId) ? titleId : null;
}

// The title ID from an NSP / NSZ's own file table, or `null` (not a PFS0, no ticket / cnmt.xml, an update). Never throws.
function readNspTitleId(filePath) {
    let fd = null;
    try {
        fd = fs.openSync(filePath, 'r');
        const head = readAt(fd, 0, 16);
        if (!head || head.toString('latin1', 0, 4) !== 'PFS0') return null;
        const headerSize = 16 + 24 * head.readUInt32LE(4) + head.readUInt32LE(8);
        if (headerSize > PFS0_HEADER_MAX) return null;
        const raw = readAt(fd, 0, headerSize);
        const table = raw && parsePfs0FileTable(raw);
        if (!table) return null;
        const fromTicket = titleIdFromTicketNames(table.files.map((f) => f.name));
        if (fromTicket) return fromTicket;
        const cnmt = table.files.find((f) => /\.cnmt\.xml$/i.test(f.name) && f.size > 0 && f.size <= CNMT_XML_MAX);
        const xml = cnmt ? readAt(fd, table.dataStart + cnmt.offset, cnmt.size) : null;
        return xml ? titleIdFromCnmtXml(xml.toString('utf8')) : null;
    } catch (err) {
        return null;
    } finally {
        if (fd !== null) try { fs.closeSync(fd); } catch (err) { /* already closed */ }
    }
}

// --- Name match against Ryujinx's own title list ---

// Scene / dump leftovers at the end of a file / folder name, dropped before the comparison.
const NAME_JUNK_TOKENS = new Set(['nsw', 'nsp', 'nsz', 'xci', 'xcz', 'proper', 'repack', 'internal', 'multi', 'eur', 'usa', 'jpn']);

// A title / file name → comparable words: no accents, ®™©, apostrophes or punctuation; `+` = "plus", `&` = "and".
function titleTokens(text) {
    return String(text == null ? '' : text)
        .replace(/[®™©'’`]/g, '') // before NFKD, which spells ™ out as "TM"
        .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\+/g, ' plus ').replace(/&/g, ' and ')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim().split(' ').filter(Boolean);
}

// A file / folder name → its words without the extension, `[…]` / `(…)` groups, the "NSW-GROUP" scene tag and the trailing junk
// words. A bare "-GROUP" stays (it cannot be told from a "Spider-Man"): such a name just does not match.
function nameTokens(rawName) {
    const s = String(rawName == null ? '' : rawName)
        .replace(/\.(nsp|nsz|xci|xcz)$/i, '')
        .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
        .replace(/[\s_.-]*NSW-[A-Za-z0-9]+\s*$/i, '');
    const words = titleTokens(s);
    while (words.length && (NAME_JUNK_TOKENS.has(words[words.length - 1]) || /^v\d+$/.test(words[words.length - 1]))) words.pop();
    return words;
}

/**
 * The title ID whose Ryujinx title equals one of `names` word for word — only an ID no other ROM holds (`claimed`), and only if exactly
 * one title matches. Exact, not a prefix: "Bayonetta" must not take "Bayonetta 3", whose own title may be missing from the list.
 * @param {string[]} names the ROM's file name and folder names (and the NFO title)
 * @param {Map<string, string>} known title ID → Ryujinx's title
 * @param {Set<string>} [claimed]
 * @returns {string|null}
 */
function matchKnownTitle(names, known, claimed = new Set()) {
    const wanted = new Set(names.map((n) => nameTokens(n).join(' ')).filter((s) => s.length >= 3));
    if (!wanted.size || !known || !known.size) return null;
    const hits = [];
    for (const [id, title] of known) {
        if (!claimed.has(id) && wanted.has(titleTokens(title).join(' '))) hits.push(id);
    }
    return hits.length === 1 ? hits[0] : null;
}

/**
 * Everything the files say about one ROM: its title ID (name, NFO, NSP file table), the NFO's title, and the names a match against
 * Ryujinx's list may use (the file and its folders up to the scanned root). Never throws.
 * @param {string} file
 * @param {string[]} roots the scanned game folders
 * @param {boolean} [sharedDir] the ROM's folder holds other games' ROMs too (then it is read like a scanned root)
 * @returns {{ titleId: string|null, title: string|null, names: string[] }}
 */
function findRomTitleId(file, roots, sharedDir = false) {
    const base = path.basename(file);
    const dir = path.dirname(file);
    const inRoot = roots.includes(dir);
    // a ROM right in a scanned root, or in a folder of several games, shares the folder (its name, its NFOs) with other games: only
    // what is named like it is its own
    const shared = inRoot || sharedDir;
    const names = [base];
    for (let d = dir; !shared && !roots.includes(d) && path.dirname(d) !== d; d = path.dirname(d)) names.push(path.basename(d));

    const stem = base.replace(/\.[^.]+$/, '');
    let titleId = extractTitleIdFromName(base) || (shared ? null : extractTitleIdFromName(path.basename(dir)));
    const sidecar = findSidecarInfo(dir, shared ? stem : null);
    if (!titleId) titleId = sidecar.titleId;
    // an extracted scene release: the ROM sits one folder below the release folder holding the NFO named like it
    const parent = path.dirname(dir);
    if (!titleId && !inRoot && !roots.includes(parent)) titleId = findSidecarInfo(parent, stem).titleId;
    if (!titleId && /\.ns[pz]$/i.test(base)) titleId = readNspTitleId(file);
    return { titleId, title: sidecar.title, names: sidecar.title ? [...names, sidecar.title] : names };
}

module.exports = {
    extractTitleIdFromName,
    findSidecarInfo,
    parsePfs0FileTable,
    titleIdFromCnmtXml,
    readNspTitleId,
    titleTokens,
    matchKnownTitle,
    findRomTitleId,
};
