// Games panel — the facet filter (△ popup: platform, genre, players on one machine, not played yet): its run-long state, main's facts
// (`get-game-facets`, lib/games/facets/game-facets.js — loaded in the background at every panel open / refresh), the matching of a row and
// the popup's per-value counts, the summary bar and the empty-list note. The popup itself is games-panel-filter.js; the chips / search
// apply it (`facetRows` in `filteredGamesRows` / `systemGamesView`). A game without the asked data drops out; "not played yet" also counts
// the panel's own launches (the sort stats). The pure helpers are exported (test/games-panel/games-panel-facets.test.js). Background:
// docs/dev/games-panel.md#filters-platform-genre-players-not-played-yet

import { FACET_PLAYER_STEPS, GAME_GENRES, GAME_PLATFORMS } from '../../shared/facet-vocabulary.js';
import { parseRetroarchEntryKey, retroarchEntryKey } from '../../shared/game-key.js';
import { btnGlyph, btnIcon } from '../controller/controller-labels.js';
import { tr } from '../i18n/i18n.js';
import { emptyState, ignoreError, loadingBlock, safeHtml, rawHtml } from '../util.js';
import { gamesFilter, refreshGamesFilterPopup } from './games-panel-filter.js';
import { renderGamesPanel } from './games-panel-render.js';
import { gamesPanelQuery } from './games-panel-search.js';
import { favoriteKeyOfRow } from './games-panel-sources.js';
import { gamesPanel, gamesPanelSystem, gamesSortStats } from './games-panel.js';

export const FACET_FILTER_NONE = Object.freeze({ platform: '', genre: '', players: 0, unplayed: false });
const FACET_EMPTY = Object.freeze([]);

// The chosen filter: kept for the run (a panel reopen keeps it, a launcher restart clears it); REPLACED, never mutated — the memos watch
// its identity. `gamesFacetData` = main's `{ keys, retro }` (null until the first answer).
export let gamesFacetFilter = FACET_FILTER_NONE;
/** @param {typeof gamesFacetFilter} v */
export function storeGamesFacetFilter(v) { gamesFacetFilter = v; }
export let gamesFacetData = null;

/** Any dimension set? Pure. */
export function isFacetFilterActive(f) {
    return !!f && (!!f.platform || !!f.genre || f.players > 0 || !!f.unplayed);
}

/** The RetroArch drill-down's filter: the system fixes the platform, only the rest applies. Pure. */
export function systemFacetFilter(f) {
    return f.platform ? { ...f, platform: '' } : f;
}

function ownFacet(obj, k) {
    return obj && typeof obj === 'object' && typeof k === 'string' && Object.hasOwn(obj, k) ? obj[k] : null;
}

/** Has the panel itself launched the game (`get-games-sort-stats`: `{ <key>: { at, totalMs } }`)? Pure. */
function ownLaunchPlayed(stats, key) {
    const s = ownFacet(stats, key);
    return !!s && (Number(s.at) > 0 || Number(s.totalMs) > 0);
}

/**
 * A row's filter values — `{ platform, genres, players, played }` — from main's facts (`data`) + the own launches (`stats`). `system` =
 * the RetroArch drill-down's system (its rows are ROM entries `{ label }`); otherwise the row's own shape: an ALL row (`favKey`, a ROM's
 * `retroSystem`), a pinned-list row (`key`, `kind`), a chip's game / emulator row (`favoriteKeyOfRow`). Pure.
 */
export function facetValuesOf(data, stats, row, system) {
    let key = null;
    let sys = system == null ? null : String(system);
    let label = '';
    if (sys != null) {
        label = String(row.label);
        key = retroarchEntryKey(sys, label);
    } else if (row.type === 'unified') {
        key = row.favKey;
        if (row.retroSystem) { sys = row.retroSystem; label = row.name; }
    } else if (row.type === 'favorite') {
        key = row.key;
        const ra = row.kind === 'retroarch' ? parseRetroarchEntryKey(key) : null;
        if (ra) { sys = ra.system; label = ra.label; }
    } else {
        key = favoriteKeyOfRow(row);
    }
    let platform = null;
    let g = null;
    let variantPlayed = false;
    if (sys != null) {
        const s = ownFacet(data && data.retro, sys);
        if (s) { platform = s.platform; g = ownFacet(s.games, label); }
        // a collapsed title (`variants`, best first): any version played — e.g. the Europe one under the USA representative — counts
        if (s && Array.isArray(row.variants)) variantPlayed = row.variants.some((v) => !!v && !!(ownFacet(s.games, String(v.label)) || {}).played);
    } else {
        g = ownFacet(data && data.keys, key);
        platform = g && g.platform;
    }
    return {
        platform: platform || null,
        genres: g && Array.isArray(g.genres) ? g.genres : FACET_EMPTY,
        players: g && Number(g.players) > 0 ? Number(g.players) : 0,
        played: !!(g && g.played) || variantPlayed || ownLaunchPlayed(stats, key),
    };
}

/** Do a row's values pass every set dimension of `filter` — except `skip` (the popup counts a dimension under the OTHER ones)? Pure. */
export function facetValuesPass(filter, v, skip) {
    if (skip !== 'platform' && filter.platform && v.platform !== filter.platform) return false;
    if (skip !== 'genre' && filter.genre && !v.genres.includes(filter.genre)) return false;
    if (skip !== 'players' && filter.players > 0 && v.players < filter.players) return false;
    if (skip !== 'unplayed' && filter.unplayed && v.played) return false;
    return true;
}

/** The rows passing `filter` (no facts yet → none). Pure. */
export function facetFilterRows(rows, filter, data, stats, system) {
    if (!data) return [];
    return rows.filter((r) => facetValuesPass(filter, facetValuesOf(data, stats, r, system)));
}

/**
 * A RetroArch system summary row (shown until the full ROM set loads) under the filter: its platform, and — with a genre / player count
 * asked for — one of its ROMs having it ("not played yet" keeps every system). Pure.
 */
export function retroSystemFacetPasses(filter, data, system) {
    const s = ownFacet(data && data.retro, system);
    if (!s || (filter.platform && s.platform !== filter.platform)) return false;
    if (!filter.genre && !(filter.players > 0)) return true;
    const loose = { ...filter, platform: '', unplayed: false };
    return Object.values(s.games || {}).some((g) => !!g && facetValuesPass(loose, {
        platform: null, genres: Array.isArray(g.genres) ? g.genres : FACET_EMPTY, players: Number(g.players) || 0, played: false,
    }));
}

/**
 * The popup's per-value counts over `rows` (what the chip lists without the filter): per dimension the rows passing every OTHER set
 * dimension, by their value — `{ platform: Map, genre: Map, players: Map<N, n> (N+ players), unplayed, total }`; `total` = passing all. Pure.
 */
export function facetCounts(rows, filter, data, stats, system) {
    const out = { platform: new Map(), genre: new Map(), players: new Map(), unplayed: 0, total: 0 };
    if (!data) return out;
    const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
    for (const r of rows) {
        const v = facetValuesOf(data, stats, r, system);
        if (v.platform && facetValuesPass(filter, v, 'platform')) bump(out.platform, v.platform);
        if (v.genres.length && facetValuesPass(filter, v, 'genre')) for (const id of v.genres) bump(out.genre, id);
        if (v.players > 1 && facetValuesPass(filter, v, 'players')) {
            for (const n of FACET_PLAYER_STEPS) if (v.players >= n) bump(out.players, n);
        }
        if (!v.played && facetValuesPass(filter, v, 'unplayed')) out.unplayed++;
        if (facetValuesPass(filter, v)) out.total++;
    }
    return out;
}

/**
 * The values ◀▶ steps through in the popup: "any" first, then the ones with a game under the other filters (the vocabulary order;
 * RetroArch's own lists after the known platforms), + the chosen one even at 0. Pure.
 */
export function facetOptions(dim, counts, filter) {
    if (dim === 'platform') {
        const known = GAME_PLATFORMS.map((p) => p.id);
        const extra = [...counts.platform.keys()].filter((id) => !known.includes(id));
        if (filter.platform && !known.includes(filter.platform) && !extra.includes(filter.platform)) extra.push(filter.platform);
        return ['', ...[...known, ...extra.sort()].filter((id) => counts.platform.get(id) || id === filter.platform)];
    }
    if (dim === 'genre') return ['', ...GAME_GENRES.filter((id) => counts.genre.get(id) || id === filter.genre)];
    return [0, ...FACET_PLAYER_STEPS.filter((n) => counts.players.get(n) || n === filter.players)];
}

/** A platform id's label: the vocabulary's name, a RetroArch-only list (`ra:<system>`) its own name. Pure. */
export function facetPlatformLabel(id) {
    const s = String(id || '');
    if (s.startsWith('ra:')) return s.slice(3);
    const p = GAME_PLATFORMS.find((x) => x.id === s);
    return p ? p.label : s;
}

/** The label of a dimension's value (`''` / 0 = any). `t` = the translator. Pure. */
export function facetValueLabel(dim, value, t) {
    if (!value) return t('games.facetAny');
    if (dim === 'platform') return facetPlatformLabel(value);
    if (dim === 'genre') return t(`games.genre.${value}`);
    return t('games.facetPlayersN', { n: value });
}

/** The one-line summary of a filter ("SNES · Platformer · 2+ players · Not played yet"). Pure. */
export function facetSummary(filter, t) {
    const parts = [];
    if (filter.platform) parts.push(facetPlatformLabel(filter.platform));
    if (filter.genre) parts.push(t(`games.genre.${filter.genre}`));
    if (filter.players > 0) parts.push(t('games.facetPlayersN', { n: filter.players }));
    if (filter.unplayed) parts.push(t('games.facetUnplayed'));
    return parts.join(' · ');
}

// --- Wiring: the state above, the panel's lists ---

/** The filter in effect in the current view (the drill-down drops the platform). */
export function currentFacetFilter() {
    return gamesPanelSystem ? systemFacetFilter(gamesFacetFilter) : gamesFacetFilter;
}

// `facetFilterRows` memoized per row array (the ALL list's ~16,000 rows are a memo themselves — the panel re-renders on every focus step).
const facetRowsMemo = new WeakMap();
export function facetRows(rows, filter, system) {
    const c = facetRowsMemo.get(rows);
    if (c && c.filter === filter && c.data === gamesFacetData && c.stats === gamesSortStats && c.system === system) return c.out;
    const out = facetFilterRows(rows, filter, gamesFacetData, gamesSortStats, system);
    facetRowsMemo.set(rows, { filter, data: gamesFacetData, stats: gamesSortStats, system, out });
    return out;
}

/** Main's facts → the state (a failed answer keeps the old ones; none at all → empty, so the filter shows "no match", not "loading"). */
export function refreshGameFacetsInBackground() {
    window.launcher.getGameFacets().then((res) => {
        const ok = !!(res && res.ok);
        if (!ok && gamesFacetData) return;
        gamesFacetData = { keys: (ok && res.keys) || {}, retro: (ok && res.retro) || {} };
        if (!gamesPanel.isOpen()) return;
        if (gamesFilter.isOpen()) refreshGamesFilterPopup();
        if (isFacetFilterActive(currentFacetFilter())) renderGamesPanel();
    }).catch(ignoreError);
}

/** The filter bar (under the chip row, like the search bar): what is filtered + the match count (null = the search bar shows it). */
export function gamesFacetBarHtml(count) {
    const f = currentFacetFilter();
    if (!isFacetFilterActive(f)) return '';
    const meta = !gamesFacetData ? tr('games.facetLoading') : (count == null ? '' : tr('games.searchCount', { n: count }));
    return safeHtml`<div class="games-search games-facet-bar"><span class="games-search-icon">${rawHtml(btnIcon('menu'))}</span>`
        + safeHtml`<span class="games-search-text">${facetSummary(f, tr)}</span><span class="games-search-meta">${meta}</span></div>`;
}

/** The empty list's note when a search / the filter emptied it (`searching` = an active search). */
export function gamesNoMatchNote(searching) {
    const faceting = isFacetFilterActive(currentFacetFilter());
    if (faceting && !gamesFacetData) return loadingBlock('sm');
    const hint = faceting ? `${btnGlyph('menu')} ${tr('games.hintFilters').toUpperCase()}` : undefined;
    if (searching) return emptyState(tr('games.searchEmpty', { q: gamesPanelQuery.trim() }), hint);
    return faceting ? emptyState(tr('games.facetEmpty'), hint) : emptyState(tr('games.emptyList'));
}
