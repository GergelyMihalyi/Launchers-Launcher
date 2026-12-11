// @ts-check
'use strict';

// Shared PCSX2/DuckStation "PS disc-image database" logic. There is NO real format difference between the two emulators here (which
// justifies a shared module, unlike the independent launcher parsers): the `GameIndex.yaml`/`gamedb.yaml` schema, the `playtime.dat`
// format (`<serial>  <seconds>  <unix s>`) and the `.ini` `[GameList]` `RecursivePaths =`/`Paths =` section are BYTE-IDENTICAL.
// Re-exported by `pcsx2-library.js`/`duckstation-library.js`. DuckStation's entries also carry a `metadata:` block (genre, players …,
// `parseGameDbMetadata` — the details / the Games panel filter, lib/games/metadata/ps-gamedb-metadata.js).

const { iniEntries } = require('../../emu-config/ini-text.js');

// Pure, regex-based lookup — NOT a full YAML parser (the files are several MB, a parser dependency is not justified for reading one
// field).
const MAX_ENTRY_CHARS = 4000; // an entry block (name, saveName, compatibility, traits, settings …) is well below this

// An entry's block: from just after its `<serial>:` line up to the next top-level key. Pure.
/** @param {string} yamlText @param {number} start */
function gameDbBlockAt(yamlText, start) {
    const block = yamlText.slice(start, start + MAX_ENTRY_CHARS);
    const next = /\n(?=\S)/.exec(block);
    return next ? block.slice(0, next.index) : block;
}

// The key index of the last database text looked up in: a scan looks up every disc of one emulator in a row, so the index is built
// once instead of a multiline regex over the whole ~5 MB text per disc (107 lookups on DuckStation's file: 39 ms → 8 ms, 2026-12-09).
/** @type {{ text: string, offsets: Map<string, number> } | null} */
let lastIndex = null;

/** @param {string} yamlText */
function offsetsOf(yamlText) {
    if (!lastIndex || lastIndex.text !== yamlText) lastIndex = { text: yamlText, offsets: gameDbOffsets(yamlText) };
    return lastIndex.offsets;
}

// The `name` (+ DuckStation's `saveName`, the Redump file name WITH the region: "Alundra 2 - A New Legend Begins (USA)" — the cover
// servers know the game by this) of the serial's entry, read only inside its own block (up to the next top-level key). null: no entry.
/** @returns {{ name: string|null, saveName: string|null } | null} */
function lookupGameEntry(yamlText, serial) {
    if (!yamlText || !serial) return null;
    const start = offsetsOf(yamlText).get(serial);
    if (start === undefined) return null;
    const block = gameDbBlockAt(yamlText, start);
    const field = (key) => {
        const f = new RegExp(`^\\s+${key}:\\s*"([^"]*)"`, 'm').exec(block);
        return f ? f[1] : null;
    };
    return { name: field('name'), saveName: field('saveName') };
}

function lookupGameName(yamlText, serial) {
    const entry = lookupGameEntry(yamlText, serial);
    return entry ? entry.name : null;
}

// The `RecursivePaths =` / `Paths =` values of the `[GameList]` section (DuckStation `settings.ini`, PCSX2 `PCSX2.ini`), in file order.
function parseGameListDirs(iniText) {
    return iniEntries(iniText, 'GameList').filter(([k, v]) => (k === 'RecursivePaths' || k === 'Paths') && v).map(([, v]) => v);
}

// `<serial>  <total seconds>  <last played, unix s>` per line (fixed-width, space-separated fields). `Map<serial,{seconds,lastPlayedAt}>`
// (`lastPlayedAt` in ms epoch, the convention of the other `recentGames` sources).
function parsePlaytime(text) {
    const map = new Map();
    for (const line of String(text == null ? '' : text).split(/\r?\n/)) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 3) continue;
        const [serial, secondsStr, tsStr] = parts;
        const seconds = Number(secondsStr);
        const ts = Number(tsStr);
        if (!serial || !Number.isFinite(seconds) || !Number.isFinite(ts)) continue;
        map.set(serial, { seconds, lastPlayedAt: ts * 1000 });
    }
    return map;
}

// `SCUS`, `974`, `72` (the parts of a boot-file name `SCUS_974.72`) → the canonical serial `SCUS-97472` — the same for PS1 and PS2.
/** @param {string} prefix @param {string} mid @param {string} suffix */
function normalizeSerial(prefix, mid, suffix) {
    return `${prefix.toUpperCase()}-${mid}${suffix}`;
}

// Every top-level key (serial) of a game database → the offset just after its `<serial>:` line — ONE pass (DuckStation's ~5 MB file:
// ~10 ms, ~10,800 keys), so many lookups need no regex over the whole text each (a regex lookup is ~0.4 ms a game). Pure.
/** @param {string} yamlText @returns {Map<string, number>} */
function gameDbOffsets(yamlText) {
    /** @type {Map<string, number>} */
    const out = new Map();
    const re = /^([^\s#][^:\n]*):[ \t]*\r?$/gm;
    for (let m = re.exec(yamlText); m; m = re.exec(yamlText)) if (!out.has(m[1])) out.set(m[1], m.index + m[0].length);
    return out;
}

const MAX_GENRES = 4;
const MAX_PLAYERS = 16;

// DuckStation's `metadata:` sub-block of an entry (PCSX2's index has none) → the details fields it has: `developer` (else `publisher`),
// `genre` ("Action / Platformer" → its parts; the `** DEMO **` marker dropped), the `releaseDate` year, `maxPlayers` (1–16). Pure.
/** @param {string} block @returns {{ developer?: string, genres?: string[], year?: number, players?: number }} */
function parseGameDbMetadata(block) {
    const at = /^ {2}metadata:[ \t]*\r?$/m.exec(String(block || ''));
    if (!at) return {};
    let meta = block.slice(at.index + at[0].length);
    const sibling = /\n {2}\S/.exec(meta); // the next key of the entry (`metadata` is mostly the last one)
    if (sibling) meta = meta.slice(0, sibling.index);
    const str = (key) => { // a double-quoted YAML string: `\\` → `\`
        const f = new RegExp(`^\\s+${key}:\\s*"([^"]*)"`, 'm').exec(meta);
        return f ? f[1].replace(/\\(["\\])/g, '$1').trim() : '';
    };
    /** @type {{ developer?: string, genres?: string[], year?: number, players?: number }} */
    const out = {};
    const developer = str('developer') || str('publisher');
    if (developer) out.developer = developer.slice(0, 120);
    const genres = [...new Set(str('genre').split(/\s+\/\s+/).map((g) => g.trim()).filter((g) => g && !/^\*.*\*$/.test(g)))];
    if (genres.length) out.genres = genres.slice(0, MAX_GENRES);
    const year = Number((/^(\d{4})-/.exec(str('releaseDate')) || [])[1]);
    if (Number.isInteger(year) && year >= 1970 && year <= 2100) out.year = year;
    const players = Number((/^\s+maxPlayers:\s*(\d+)\s*$/m.exec(meta) || [])[1]);
    if (Number.isInteger(players) && players >= 1 && players <= MAX_PLAYERS) out.players = players;
    return out;
}

module.exports = {
    lookupGameName, lookupGameEntry, parseGameListDirs, parsePlaytime, normalizeSerial, gameDbOffsets, gameDbBlockAt, parseGameDbMetadata,
};
