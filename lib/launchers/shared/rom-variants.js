// @ts-check
'use strict';

// Collapsing a ROM list by its No-Intro-style labels (pure). (1) The SAME label several times = the same ROM scanned from several folders
// (RetroArch names a ROM from its own database by CONTENT, so copies — even renamed ones — share the label) → one entry. (2) The VARIANTS of
// one title (region, revision, beta, hack, …) → one representative + its `variants`. Only the KNOWN tags come off the title: an unknown
// parenthesis (a publisher "(Capcom)", "(Disc 1)", MAME's "(set 1)") stays part of the group key, so two different games never merge.
// Preference order: USA first (user decision, 2026-12-05). Used by lib/games/retroarch-lists.js and the RetroArch summary count.
// Background: docs/dev/launchers/retroarch.md#duplicates-and-variants

const { splitArchivePath } = require('./libretro-archive-path.js');

// Region → rank (lower = preferred). The release regions of No-Intro / the libretro databases; a label without one ranks last.
const REGION_RANK = {
    usa: 0,
    world: 1,
    europe: 2, uk: 2, australia: 2, canada: 2, 'new zealand': 2,
    germany: 3, france: 3, spain: 3, italy: 3, netherlands: 3, sweden: 3, scandinavia: 3, denmark: 3, finland: 3, norway: 3,
    portugal: 3, greece: 3, russia: 3, poland: 3, belgium: 3, austria: 3, switzerland: 3, ireland: 3, croatia: 3,
    brazil: 4, 'latin america': 4, mexico: 4, argentina: 4, 'south africa': 4, india: 4,
    japan: 5,
    asia: 6, korea: 6, china: 6, taiwan: 6, 'hong kong': 6,
    unknown: 7,
};
const NO_REGION_RANK = 7;
// The short region codes of the NES database ("(JP-US)", "(EU-US)").
const REGION_CODES = {
    US: 'usa', JP: 'japan', EU: 'europe', UK: 'uk', AU: 'australia', BR: 'brazil', KR: 'korea', CN: 'china', TW: 'taiwan', AS: 'asia',
    FR: 'france', DE: 'germany', ES: 'spain', IT: 'italy',
};
// Re-releases of the same game (penalized only after region / language).
const EDITIONS = new Set([
    'virtual console', 'switch online', 'classic mini', 'np', 'nintendo power', 'sega game toshokan', 'sega channel', 'playchoice-10',
    'gamecube edition', 'sega ages', 'game no kanzume',
]);

// How unofficial / broken a variant is — the FIRST criterion (a released game beats a beta of the preferred region).
const SEVERITY = { none: 0, unlicensed: 1, prerelease: 2, unofficial: 3, broken: 4 };
const PRERELEASE_RE = /^(?:beta|alpha|proto(?:type)?|possible proto|sample|demo|tech demo|trade demo|kiosk|debug|preview|promo|pre-?production)(?:\s+\d+)?$/i;
const LANGS_RE = /^[A-Z][a-z](?:-[A-Za-z]+)?(?:\s*[,+]\s*[A-Z][a-z](?:-[A-Za-z]+)?)*$|^[a-z]{2}(?:-[a-z]{2})+$|^M\d{1,2}$/;
const REVISION_RE = /^(?:Rev\s+([0-9A-Z][\w.]*)|v\s?(\d[\d.]*)[a-z]?)$/i;
const DATE_RE = /^\d{4}(?:-[\dx]{2}){0,2}$/i;

// "1" → 1, "A" → 1, "PRG1" → 1, "1.1" → 1.1.
function revisionValue(token) {
    const t = String(token).replace(/^PRG/i, '');
    if (/^\d/.test(t)) return parseFloat(t) || 0;
    if (/^[A-Z]$/i.test(t)) return t.toUpperCase().charCodeAt(0) - 64;
    return 0;
}

// The region rank of a tag's text, or null if it is not a region tag ("USA, Europe" → 0; "JP-US" → 0).
function regionRankOf(text) {
    const parts = text.split(/\s*,\s*/).map((p) => p.toLowerCase());
    if (parts.every((p) => Object.prototype.hasOwnProperty.call(REGION_RANK, p))) return Math.min(...parts.map((p) => REGION_RANK[p]));
    if (/^[A-Z]{2}(?:-[A-Z]{2})*$/.test(text)) {
        const codes = text.split('-');
        if (codes.every((c) => REGION_CODES[c])) return Math.min(...codes.map((c) => REGION_RANK[REGION_CODES[c]]));
    }
    return null;
}

// "Title (A) (B) [c]" → { title: 'Title', tags: [{ square: false, text: 'A' }, …] } — only the TRAILING tags; a label that is a single tag
// stays the title.
function splitLabel(label) {
    let rest = String(label == null ? '' : label).trim();
    const tags = [];
    for (;;) {
        const close = rest[rest.length - 1];
        const open = close === ')' ? '(' : close === ']' ? '[' : null;
        if (!open) break;
        const at = rest.lastIndexOf(open);
        const text = rest.slice(at + 1, -1);
        if (at <= 0 || text.includes(close)) break;
        tags.unshift({ square: open === '[', text: text.trim() });
        rest = rest.slice(0, at).trimEnd();
    }
    return { title: rest, tags };
}

// A square-bracket tag (GoodTools-style dump flags): never part of the group key, classified when known.
function applySquareTag(text, info) {
    if (/^(?:tr\s|T[+-])/.test(text)) { // fan translation — into English it is the wanted one, otherwise a hack
        if (/^(?:tr\s+en\b|T[+-]En)/i.test(text)) { info.english = true; info.langSeen = true; } else info.severity = Math.max(info.severity, SEVERITY.unofficial);
    } else if (/^[bo]\d*(?:\s|$)/.test(text) || /^t\d*(?:\s*\+.*)?$/.test(text)) info.severity = SEVERITY.broken; // bad / overdump / trainer
    else if (/^[hp](?:$|[\s\dA-Z])/.test(text)) info.severity = Math.max(info.severity, SEVERITY.unofficial); // hack / pirate
    else if (/^a\d*(?:\s|$)/.test(text)) info.penalty = 1; // alternate dump
    else {
        const rev = text.match(REVISION_RE);
        if (rev) info.revision = Math.max(info.revision, revisionValue(rev[1] || rev[2]));
    }
}

// A parenthesized tag: a known one goes into `info`; an unknown one is returned (it stays in the group key).
function applyRoundTag(text, info) {
    const region = regionRankOf(text);
    if (region != null) { info.region = Math.min(info.region, region); return null; }
    if (LANGS_RE.test(text)) {
        info.langSeen = true;
        if (/(?:^|[,+\s-])En\b/i.test(text)) info.english = true;
        return null;
    }
    const rev = text.match(REVISION_RE);
    if (rev) { info.revision = Math.max(info.revision, revisionValue(rev[1] || rev[2])); return null; }
    if (PRERELEASE_RE.test(text)) { info.severity = Math.max(info.severity, SEVERITY.prerelease); return null; }
    if (/^(?:pirate|hack|bootleg)$/i.test(text)) { info.severity = Math.max(info.severity, SEVERITY.unofficial); return null; }
    if (/^(?:unl|unlicensed|aftermarket|homebrew)$/i.test(text)) { info.severity = Math.max(info.severity, SEVERITY.unlicensed); return null; }
    if (/^alt(?:\s+\d+)?$/i.test(text)) { info.penalty = 1; return null; }
    if (text.split(/\s*,\s*/).every((p) => EDITIONS.has(p.toLowerCase()))) { info.penalty = 1; return null; }
    if (DATE_RE.test(text) || text === '-') return null;
    return text;
}

/**
 * @typedef {{ key: string, severity: number, region: number, english: boolean, penalty: number, revision: number }} RomLabelInfo
 */

// The parse is cached per label (a grouping call sees ~10,000 labels, mostly the same ones again) — the returned object is SHARED, read-only.
/** @type {Map<string, RomLabelInfo>} */
const parseCache = new Map();
const PARSE_CACHE_MAX = 50000;

/**
 * The group key + the ranking facts of a label.
 * @param {string} label
 * @returns {RomLabelInfo}
 */
function parseRomLabel(label) {
    const s = String(label == null ? '' : label);
    const hit = parseCache.get(s);
    if (hit) return hit;
    const { title, tags } = splitLabel(s);
    const info = { severity: 0, region: NO_REGION_RANK, english: false, langSeen: false, penalty: 0, revision: 0 };
    // The NES database writes the revision INTO the title: "Zelda II - The Adventure of Link Rev PRG0 (Nintendo) (Europe)".
    let base = title;
    const inTitle = base.match(/\sRev\s+([0-9A-Z][\w.]*)$/);
    if (inTitle) { info.revision = revisionValue(inTitle[1]); base = base.slice(0, inTitle.index); }
    const kept = [];
    for (const tag of tags) {
        if (tag.square) applySquareTag(tag.text, info);
        else {
            const unknown = applyRoundTag(tag.text, info);
            if (unknown != null) kept.push(`(${unknown})`);
        }
    }
    // Without a language tag the English-speaking regions count as English.
    if (!info.langSeen) info.english = info.region <= REGION_RANK.europe;
    const key = [base, ...kept].join(' ').toLowerCase().replace(/\s+/g, ' ').trim() || s.toLowerCase();
    const out = { key, severity: info.severity, region: info.region, english: info.english, penalty: info.penalty, revision: info.revision };
    if (parseCache.size >= PARSE_CACHE_MAX) parseCache.clear();
    parseCache.set(s, out);
    return out;
}

// Which of two variants is the better representative: released before beta before hack, USA first, English, original before re-release /
// alternate dump, the newest revision, and finally the label (deterministic).
function compareVariants(a, b) {
    const x = parseRomLabel(a.label);
    const y = parseRomLabel(b.label);
    return (x.severity - y.severity) || (x.region - y.region) || (Number(y.english) - Number(x.english)) || (x.penalty - y.penalty)
        || (y.revision - x.revision) || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0);
}

// The file name of a ROM path without extension, lower case — of the archive AND of the member after `#` (RetroArch's zip notation).
function romFileStems(romPath) {
    const { file: archive, member } = splitArchivePath(String(romPath || ''));
    const stem = (p) => (p ? p.slice(p.lastIndexOf('/') + 1).replace(/\.[^./]*$/, '').toLowerCase() : '');
    return { archive: stem(archive), member: stem(member) };
}

// Which copy of the same ROM stays: one the user configured something for (per-ROM settings are keyed by path), then the one whose file is
// named like the label (the clean collection), then the first one.
function keeperScore(game, preferPaths) {
    if (preferPaths && preferPaths.has(game.path)) return 0;
    const label = String(game.label).toLowerCase();
    const { archive, member } = romFileStems(game.path);
    if (member === label || (!member && archive === label)) return 1;
    if (archive === label) return 2;
    return 3;
}

/**
 * Layer 1: one entry per label (the same ROM from several folders). The order of the first occurrences is kept; an entry without a label
 * stays as it is.
 * @template {{ label?: any, path?: any }} G
 * @param {G[]} games
 * @param {{ preferPaths?: Set<string> | null }} [opts]
 * @returns {G[]}
 */
function collapseSameLabel(games, { preferPaths = null } = {}) {
    /** @type {Map<string, number>} */
    const at = new Map();
    const out = [];
    for (const g of Array.isArray(games) ? games : []) {
        const label = g && typeof g.label === 'string' ? g.label : '';
        if (!label) { out.push(g); continue; }
        const i = at.get(label);
        if (i === undefined) { at.set(label, out.length); out.push(g); continue; }
        if (keeperScore(g, preferPaths) < keeperScore(out[i], preferPaths)) out[i] = g;
    }
    return out;
}

/**
 * Layer 2: one representative per title, with ALL members (itself included, best first) in `variants` when there is more than one. The
 * representative is the best-ranked member — or, if the user pinned / collected one of them (`preferLabels`), the best of those. The order
 * of the groups' first occurrences is kept.
 * @param {Array<{ label?: any, path?: any, cover?: any }>} games
 * @param {{ preferLabels?: Set<string> | null }} [opts]
 */
function groupRomVariants(games, { preferLabels = null } = {}) {
    /** @type {Map<string, any[]>} */
    const groups = new Map();
    const order = [];
    for (const g of Array.isArray(games) ? games : []) {
        const label = g && typeof g.label === 'string' ? g.label : '';
        const key = label ? parseRomLabel(label).key : `\u0000${order.length}`;
        let members = groups.get(key);
        if (!members) { members = []; groups.set(key, members); order.push(key); }
        members.push(g);
    }
    return order.map((key) => {
        const members = groups.get(key);
        if (members.length === 1) return members[0];
        const sorted = [...members].sort(compareVariants);
        const rep = (preferLabels && sorted.find((m) => preferLabels.has(m.label))) || sorted[0];
        return { ...rep, variants: sorted.map((m) => ({ label: m.label, path: m.path, cover: m.cover || null })) };
    });
}

/**
 * How many entries a label list gives after layer 1 (and layer 2 with `grouped`) — the summary count without building the list.
 * @param {Array<string|null|undefined>} labels
 * @param {{ grouped?: boolean }} [opts]
 */
function countRomEntries(labels, { grouped = false } = {}) {
    const seen = new Set();
    let unnamed = 0;
    for (const l of labels) {
        if (typeof l !== 'string' || !l) { unnamed++; continue; }
        seen.add(grouped ? parseRomLabel(l).key : l);
    }
    return seen.size + unnamed;
}

module.exports = {
    parseRomLabel, compareVariants, collapseSameLabel, groupRomVariants, countRomEntries, romFileStems, REGION_RANK,
};
