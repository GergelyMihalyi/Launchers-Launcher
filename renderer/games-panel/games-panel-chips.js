// The Games panel's source chips (the root view's L2/R2 row): which chips exist, which rows a chip shows (`filteredGamesRows`, + the
// search's per-chip match count), their labels and HTML. 'all' (ALL) always, ★ FAVORITE when a game is pinned, every non-empty game
// collection (games-panel-collections.js — the user's own lists, right after the favorites), then every source actually present
// (Steam/GOG/Epic/Amazon/…, 'retro', the emulators). The pinned-list chips (★ FAVORITE, a collection) show their stored games in the
// favorites' row shape (`pinnedSourceRows`); the others narrow the loaded rows (`sourceIncluded`). Background:
// docs/dev/games-panel.md#the-panel-ui

import { CUSTOM_GAMES_SOURCE_ID } from '../../shared/launcher-registry.js';
import { tr } from '../i18n/i18n.js';
import { rawHtml, safeHtml } from '../util.js';
import { collectionChipIds, gameCollectionById, gameCollections, isGameCollectionId } from './games-panel-collections.js';
import { facetRows, gamesFacetData, gamesFacetFilter, isFacetFilterActive, retroSystemFacetPasses } from './games-panel-facets.js';
import { backgroundSourceLoading } from './games-panel-data.js';
import { favoriteRows } from './games-panel-favorites.js';
import { gamesHiddenGames, gamesHiddenSources, gamesShowHidden, isGameFiltered } from './games-panel-filter.js';
import { effectiveViewMode } from './games-panel-nav.js';
import { gamesPanelQuery, isSearchActive, searchRows } from './games-panel-search.js';
import { EMULATOR_SOURCES, GAME_SOURCES, SOURCE_FILTER_LABELS, favoriteKeyOfRow } from './games-panel-sources.js';
import { buildUnifiedRows, effectiveSortMode, sortGameRows } from './games-panel-unified.js';
import { gamesPanelFavorites, gamesPanelRetroUnified, gamesPanelRows, gamesPanelSource, gamesSortModeMap, gamesSortStats, gamesViewModeMap } from './games-panel.js';

export function availableSources() {
    const out = ['all'];
    if (gamesPanelFavorites.length) out.push('fav');
    out.push(...collectionChipIds(gameCollections));
    for (const s of GAME_SOURCES) {
        if (gamesPanelRows.some((r) => r.type === 'game' && r.source === s.id)) out.push(s.id);
    }
    if (gamesPanelRows.some((r) => r.type === 'retro-system')) out.push('retro');
    for (const s of EMULATOR_SOURCES) {
        if (gamesPanelRows.some((r) => r.type === s.type) || (s.id === gamesPanelSource && backgroundSourceLoading(s.id))) out.push(s.id);
    }
    return out;
}

// The source ids toggleable in the `gamesFilterOverlay` popup — the same list as the chip row MINUS 'all' and the pinned lists (★ FAVORITE,
// the collections), as those are not launcher sources.
export function filterableSources() {
    return availableSources().filter((s) => s !== 'all' && !isPinnedSource(s));
}

/** A chip that shows a stored game list (★ FAVORITE or a game collection) instead of narrowing the loaded rows. Pure. */
export function isPinnedSource(s) {
    return s === 'fav' || isGameCollectionId(s);
}

/** The rows of a pinned-list chip (the favorites' row shape), or null for any other chip. */
function pinnedSourceRows(source) {
    if (source === 'fav') return favoriteRows();
    if (isGameCollectionId(source)) return favoriteRows((gameCollectionById(source) || { games: [] }).games);
    return null;
}

// Pure core: should the rows of source `id` appear under the `source` chip, given that `hiddenIds` (Set) holds the source ids excluded in
// the filter popup. For `source === 'all'` (ALL) the exclusion counts; for a specific chip (L2/R2 cycle) it does NOT.
export function sourceIncluded(source, hiddenIds, id) {
    if (source === 'all') return !hiddenIds.has(id);
    return source === id;
}

export function filterChipLabel(s) {
    if (s === 'all') return tr('games.filterAll');
    if (s === 'fav') return tr('games.filterFav');
    if (s === CUSTOM_GAMES_SOURCE_ID) return tr('games.filterCustom');
    if (isGameCollectionId(s)) {
        const c = gameCollectionById(s);
        return c ? c.name.toUpperCase() : s;
    }
    return SOURCE_FILTER_LABELS[s] || s.toUpperCase();
}

// Source filter: the 'retro' chip hides the grid, any game chip the retro list; 'fav' / a collection only its pinned games; an emulator chip narrows to
// its own row(s) (`emulatorRows[id]`). 'all' (ALL) merges the rows of Steam/GOG/Epic/Amazon/Lutris + every EMULATOR_SOURCES emulator into ONE
// alphabetical `unifiedRows` list, EXCEPT RetroArch (`retroRows` stays separate below). Every returned row gets a `row.grid` boolean field
// (`gamesViewMode`: `★ FAVORITE` and ALL with the `'all'` mode, the individual chips with their own id; the RetroArch system summary is never a
// grid) — read by the section choice of `renderGamesPanel()` and by `isGridRow()`. `source` = the chip (default: the active one) — the
// search's per-chip match counts (`chipMatchCounts`) run it for every chip, so it reads no other chip-dependent state. `facets` = the △
// filter (games-panel-facets.js; the popup counts with `FACET_FILTER_NONE`): it narrows like the search, BEFORE it — the RetroArch
// systems turn into the flat ROM list with it too.
export function filteredGamesRows(source = gamesPanelSource, facets = gamesFacetFilter) {
    const gridOf = (id) => effectiveViewMode(gamesViewModeMap, id) === 'grid';
    // Live search: AFTER the chip filtering, on the active source's rows — with an inactive search (< SEARCH_MIN_CHARS) `find` is the identity.
    // Filtering runs on the ORIGINAL row objects (the `_sk` key is cached there), the `tag()` copies only come after.
    const q = gamesPanelQuery;
    const searching = isSearchActive(q);
    const faceting = isFacetFilterActive(facets);
    const find = (rows) => {
        const picked = faceting ? facetRows(rows, facets) : rows;
        return searching ? searchRows(picked, q) : picked;
    };
    const included = (id) => sourceIncluded(source, gamesHiddenSources, id);
    const pinned = pinnedSourceRows(source); // ★ FAVORITE / a game collection
    if (pinned) {
        const grid = gridOf('all');
        return { gameRows: find(pinned).map((r) => ({ ...r, grid })), retroRows: [], emulatorRows: {}, unifiedRows: [] };
    }
    if (source === 'all') {
        const grid = gridOf('all');
        const unifiedRows = find(buildUnifiedRows(grid));
        // If the full RetroArch ROM set is already merged into the shared list, the per-system summary is unnecessary (the RETRO chip's drill-down
        // stays); until it is loaded (or if it failed), the summary shows the old way.
        const retroMerged = included('retro') && !!(gamesPanelRetroUnified && gamesPanelRetroUnified.length);
        let retroRows = (included('retro') && !retroMerged)
            ? gamesPanelRows.filter((r) => r.type === 'retro-system') : [];
        // Until the ROM set is loaded, the system summary is filtered by the system NAME (and its platform / ROMs' data).
        if (faceting) retroRows = retroRows.filter((r) => retroSystemFacetPasses(facets, gamesFacetData, r.system));
        if (searching) retroRows = searchRows(retroRows, q, (r) => r.system);
        return { gameRows: [], retroRows, emulatorRows: {}, unifiedRows };
    }
    const tag = (rows, id) => { const grid = gridOf(id); return rows.map((r) => ({ ...r, grid })); };
    const sortMode = effectiveSortMode(gamesSortModeMap, source);
    const sorted = (rows) => sortGameRows(rows, sortMode, gamesSortStats)
        .filter((r) => !isGameFiltered(favoriteKeyOfRow(r)));
    const gameRows = tag(find(sorted(gamesPanelRows.filter((r) => r.type === 'game' && included(r.source)))), source);
    let retroRows = included('retro') ? gamesPanelRows.filter((r) => r.type === 'retro-system') : [];
    let unifiedRows = [];
    if ((searching || faceting) && retroRows.length) {
        if (gamesPanelRetroUnified && gamesPanelRetroUnified.length) {
            // RETRO chip + search / filter: instead of the system summary, a FLAT list of ROM matches across systems. The copies point to the
            // persistent row via `_src` (the lazy cover patch writes back there).
            const grid = gridOf('retro');
            unifiedRows = find(gamesPanelRetroUnified).filter((r) => !isGameFiltered(r.favKey)).map((r) => ({ ...r, grid, _src: r }));
            retroRows = [];
        } else {
            // no ROM set yet: by system name (and its platform / ROMs' data)
            if (faceting) retroRows = retroRows.filter((r) => retroSystemFacetPasses(facets, gamesFacetData, r.system));
            retroRows = searchRows(retroRows, q, (r) => r.system);
        }
    }
    // The own sections of the registry emulators (EMULATOR_SOURCES) — source id → rows (at most one non-empty per the active chip; the render
    // walks them in registry order).
    /** @type {Record<string, any[]>} */
    const emulatorRows = {};
    for (const src of EMULATOR_SOURCES) {
        if (!included(src.id)) continue;
        const rows = tag(find(sorted(gamesPanelRows.filter((r) => r.type === src.type))), src.id);
        if (rows.length) emulatorRows[src.id] = rows;
    }
    return { gameRows, retroRows, emulatorRows, unifiedRows };
}

// --- Search v2: the match count on every chip, a chip without a match dimmed ---

// Rows of a `filteredGamesRows()` result that the panel would list (= its focusable rows). Pure.
export function filteredRowCount(res) {
    return res.gameRows.length + res.unifiedRows.length + res.retroRows.length
        + Object.values(res.emulatorRows).reduce((n, rows) => n + rows.length, 0);
}

// Chip id → how many rows it would show with the current search / △ filter (`filteredGamesRows(chip)` — exactly what switching to it
// lists), or `null` without either. The panel re-renders on every focus step, so it is memoized on everything a count depends on (the
// arrays are replaced, never mutated, on a change — the hidden-source Set is, hence its content in the key).
let chipCountsMemo = { key: /** @type {any[]|null} */ (null), counts: /** @type {Map<string, number>|null} */ (null) };
function chipMatchCounts(sources) {
    if (!isSearchActive(gamesPanelQuery) && !isFacetFilterActive(gamesFacetFilter)) return null;
    const key = [gamesPanelQuery, sources.join('|'), gamesPanelRows, gamesPanelRetroUnified, gamesPanelFavorites, gameCollections,
        [...gamesHiddenSources].join('|'), gamesHiddenGames, gamesShowHidden, gamesViewModeMap, gamesFacetFilter, gamesFacetData,
        gamesSortStats];
    const prev = chipCountsMemo.key;
    if (prev && prev.length === key.length && prev.every((v, i) => v === key[i])) return chipCountsMemo.counts;
    const counts = new Map(sources.map((s) => [s, filteredRowCount(filteredGamesRows(s))]));
    chipCountsMemo = { key, counts };
    return counts;
}

export function gamesFilterHtml(sources) {
    const counts = chipMatchCounts(sources);
    return '<div class="games-filter">' + sources.map((s) => {
        const n = counts ? counts.get(s) : null;
        const cls = `games-filter-chip${s === gamesPanelSource ? ' active' : ''}${n === 0 ? ' no-match' : ''}`;
        return safeHtml`<span class="${cls}">${filterChipLabel(s)}${n == null ? '' : rawHtml(safeHtml`<span class="games-filter-count">${n}</span>`)}</span>`;
    }).join('') + '</div>';
}
