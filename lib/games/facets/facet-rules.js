// @ts-check
'use strict';

// The pure rules that map one game's source data onto the shared filter vocabulary (shared/facet-vocabulary.js): its platform, its
// genre ids, the most players who can play it at once on ONE machine. No I/O — lib/games/facets/game-facets.js feeds it. Background:
// docs/dev/games-panel.md#filters-platform-genre-players-not-played-yet

const { GAME_PLATFORMS, GAME_GENRES } = require('../../../shared/facet-vocabulary.js');
const { EMU_SYSTEMS } = require('../../emu-setup/emu-systems.js');

const MAX_PLAYERS = 16;

// A source's genre word → the shared ids it means (a word may mean two: "Action RPG"). English words only — every source but Steam
// gives English genres (Steam's are localized: its genre ids go through `STEAM_GENRE_IDS`).
/** @type {Array<[RegExp, string]>} */
const GENRE_RULES = [
    [/\baction\b|\barcade\b|beat.?.?em|brawler|hack.?(and|&|n).?slash|run.?(and|&|n).?gun/, 'action'],
    [/adventure|point.?(and|&|n).?click|visual novel|interactive (movie|fiction)/, 'adventure'],
    [/platform/, 'platformer'],
    [/\brpg\b|role.?playing|\bjrpg\b|dungeon/, 'rpg'],
    [/shoot|\bfps\b|shmup|\bgun\b|light.?gun/, 'shooter'],
    [/fight|\bversus\b/, 'fighting'],
    [/\brac(e|er|ers|ing)\b|\bdriv(e|er|ing)\b|\bkart|motorsport/, 'racing'],
    [/(?<!motor)sport|soccer|football|\bgolf|tennis|basketball|baseball|hockey|volleyball|cricket|rugby/, 'sports'],
    [/\bski(ing)?\b|snowboard|skat(e|ing)|boxing|wrestl|olympic|bowling|fishing|billiard|athlet/, 'sports'],
    [/strateg|tactic|\brts\b|\b4x\b|tower defen[cs]e|war ?game|turn.?based/, 'strategy'],
    [/puzzle|logic|thinking|quiz|trivia|word game|mahjong|match.?3/, 'puzzle'],
    [/simulat|\bsim\b|flight|management|tycoon|farming|cooking|virtual pet|city.?build|god game|construction/, 'simulation'],
    [/horror/, 'horror'],
    [/music|rhythm|danc(e|ing)|karaoke/, 'music'],
    [/party|board ?game|\bboard\b|card game|\bcards?\b|casino|gambling|pinball|table ?top|mini.?games?/, 'party'],
];

// Steam's genre ids (stable — the descriptions are in the store answer's language): only those that mean a genre (Indie, Casual, Free
// to Play, Early Access … do not).
/** @type {Record<string, string>} */
const STEAM_GENRE_IDS = { 1: 'action', 2: 'strategy', 3: 'rpg', 9: 'racing', 18: 'sports', 25: 'adventure', 28: 'simulation' };

// Steam store categories: local multiplayer on one machine (Shared/Split Screen, its PvP / Co-op variants, Remote Play Together — Steam
// offers that only for local multiplayer games) and Single-player.
const STEAM_LOCAL_MULTI = new Set([24, 37, 39, 44]);
const STEAM_SINGLE = 2;

const genreCache = new Map();

/**
 * Genre words (any source, English) → the shared genre ids, in the vocabulary's order. Unknown words drop out. Pure (memoized per word).
 * @param {unknown} names
 * @returns {string[]}
 */
function genreIds(names) {
    const out = new Set();
    for (const raw of Array.isArray(names) ? names : []) {
        if (typeof raw !== 'string' || !raw) continue;
        let ids = genreCache.get(raw);
        if (!ids) {
            const word = raw.toLowerCase();
            ids = GENRE_RULES.filter(([re]) => re.test(word)).map(([, id]) => id);
            if (genreCache.size > 5000) genreCache.clear();
            genreCache.set(raw, ids);
        }
        for (const id of ids) out.add(id);
    }
    return GAME_GENRES.filter((id) => out.has(id));
}

/** Steam genre ids (strings or numbers) → the shared genre ids. Pure. @param {unknown} ids @returns {string[]} */
function steamGenreIds(ids) {
    const out = new Set((Array.isArray(ids) ? ids : []).map((id) => STEAM_GENRE_IDS[String(id)]).filter(Boolean));
    return GAME_GENRES.filter((id) => out.has(id));
}

/**
 * Steam store category ids → the players on one machine: 2 (= at least two) for local multiplayer, 1 for a single-player game without
 * it, null when the categories say neither. Pure.
 * @param {unknown} categories
 * @returns {number|null}
 */
function steamLocalPlayers(categories) {
    const ids = new Set((Array.isArray(categories) ? categories : []).map(Number));
    if ([...STEAM_LOCAL_MULTI].some((id) => ids.has(id))) return 2;
    return ids.has(STEAM_SINGLE) ? 1 : null;
}

/** `Split screen` / `split-screen` → `split-screen`. @param {unknown} s */
function modeSlug(s) {
    return typeof s === 'string' ? s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '';
}

/**
 * The game modes of a store (GOG gamesdb / Amazon: `single-player`, `multiplayer`, `co-operative`, `split-screen` …) → the players on
 * one machine: 2 (at least two) with split / shared screen, 1 for a single-player game without it, null otherwise (online multiplayer
 * says nothing about one machine). Pure.
 * @param {unknown} modes
 * @returns {number|null}
 */
function modesLocalPlayers(modes) {
    const slugs = (Array.isArray(modes) ? modes : []).map(modeSlug).filter(Boolean);
    if (slugs.some((m) => /split-?screen|shared-?screen|local|couch/.test(m))) return 2;
    return slugs.some((m) => /^single/.test(m)) ? 1 : null;
}

/** A max. player count from a database (a number or numeric string) → 1…16, or null. Pure. @param {unknown} n */
function playerCount(n) {
    const v = typeof n === 'string' ? Number(n.trim()) : n;
    return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_PLAYERS ? v : null;
}

/** @type {Map<string, string>} RetroArch system name → platform id */
const RETRO_PLATFORMS = new Map([
    ...EMU_SYSTEMS.filter((s) => s.libretro).map((s) => /** @type {[string, string]} */ ([s.libretro || '', s.folder])),
    ...GAME_PLATFORMS.flatMap((p) => (p.libretro || []).map((name) => /** @type {[string, string]} */ ([name, p.id]))),
]);
const RETRO_PREFIXES = GAME_PLATFORMS.flatMap((p) => (p.libretroPrefixes || []).map((pre) => ({ pre, id: p.id })));

/**
 * The platform of a RetroArch playlist (system): the game folder table's / the vocabulary's id, else `ra:<system>` (its own platform).
 * Pure.
 * @param {string} system
 */
function platformOfRetroSystem(system) {
    const known = RETRO_PLATFORMS.get(system);
    if (known) return known;
    const pre = RETRO_PREFIXES.find((p) => system.startsWith(p.pre));
    return pre ? pre.id : `ra:${system}`;
}

/**
 * One game's filter facts, only the known ones: `{ platform?, genres?, players?, played? }`. Pure.
 * @param {{ platform?: string|null, genres?: string[], players?: number|null, played?: boolean }} f
 */
function compactFacets(f) {
    /** @type {{ platform?: string, genres?: string[], players?: number, played?: true }} */
    const out = {};
    if (f.platform) out.platform = f.platform;
    if (f.genres && f.genres.length) out.genres = f.genres;
    if (f.players) out.players = f.players;
    if (f.played) out.played = true;
    return out;
}

module.exports = {
    genreIds, steamGenreIds, steamLocalPlayers, modesLocalPlayers, modeSlug, playerCount, platformOfRetroSystem, compactFacets,
    GENRE_RULES, STEAM_GENRE_IDS,
};
