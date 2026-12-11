// The Games panel's "ALL" view: ONE name-sorted, memoized list of every source (Steam/GOG/Epic/Amazon/Lutris + every EMULATOR_SOURCES
// emulator + the loaded RetroArch ROM set) + its windowed (virtualized) display (~16,000 rows — the window: games-panel-virtual.js).
// `renderGamesPanel()` calls `buildUnifiedRows()`/`unifiedSectionHtml()`.
// The pure helpers are tested on their own (test/games-panel/games-panel-unified.test.js).

import { retroarchEntryKey } from '../../shared/game-key.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { safeHtml, rawHtml } from '../util.js';
import { gamesGridHtml } from './games-panel-cells.js';
import { sourceIncluded } from './games-panel-chips.js';
import { favoriteKeySet } from './games-panel-favorites.js';
import { gamesHiddenGames, gamesHiddenSources, gamesShowHidden, hiddenMark, isGameFiltered, newMark } from './games-panel-filter.js';
import { EMULATOR_SOURCES, EMULATOR_SOURCE_BY_TYPE, GAME_SOURCE_BY_ID, emulatorRowKey, favoriteKeyOfRow, gameRowKey } from './games-panel-sources.js';
import { gamesPanelFocusIndex, gamesPanelGridCols, gamesPanelRetroUnified, gamesPanelRows, gamesSortModeMap, gamesSortStats } from './games-panel.js';
import { virtAttrs, virtualSlice } from './games-panel-virtual.js';

// Memo of the merged, sorted ALL list (key: the references of the source arrays + the excluded source ids + the grid/list mode).
let gamesUnifiedCache = null;
/** @param {typeof gamesUnifiedCache} v */
export function setGamesUnifiedCache(v) { gamesUnifiedCache = v; }
// --- "ALL" + RetroArch: the full ROM set (~15,700 items) in the shared list ---
// The panel's "rerender everything on every nav step" model could not handle a list this big, so (1) the merged, sorted list is MEMOIZED
// (only rebuilt on a data/mode/filter change), (2) above the threshold only the WINDOW around the focus goes into the DOM
// (games-panel-virtual.js).

// One shared, filter-free collator — the exact equivalent of `localeCompare(…, 'hu', {numeric, sensitivity:'base'})`, but it does not
// instantiate on every comparison (with 16,000 items that difference is seconds).

const NAME_COLLATOR = new Intl.Collator('hu', { numeric: true, sensitivity: 'base' });

// "Nintendo - Super Nintendo Entertainment System" -> "Super Nintendo Entertainment System".

export function retroSystemShort(system) {
    const s = String(system || '');
    const i = s.lastIndexOf(' - ');
    return i >= 0 ? s.slice(i + 3) : s;
}

// From the grouped response of `list-retroarch-all-games` (`[{system, games:[{label,path,cover,variants?}]}]`) a single, name-sorted `'unified'`
// row array (the shape of `toUnifiedRow()` + `retroSystem`/`sourceDetail`) — the launch/favorite key matches the `retroarch:<system>:<label>`
// format of the RetroArch drill-down, so pinning and launching work the same way. `variants`: the collapsed versions of the title (main,
// lib/games/retroarch-lists.js) — the details view's "Versions" row (games-panel-variants.js).

export function retroGroupsToUnifiedRows(groups) {
    const out = [];
    for (const grp of groups || []) {
        const detail = retroSystemShort(grp.system);
        for (const g of grp.games || []) {
            const label = String(g.label == null ? '' : g.label);
            out.push({
                type: 'unified', name: label, sourceLabel: 'RETRO', sourceDetail: detail, cover: g.cover || null,
                favKey: retroarchEntryKey(grp.system, label),
                launch: { kind: 'retroarch', params: { system: grp.system, path: g.path } },
                retroSystem: grp.system, grid: false, variants: Array.isArray(g.variants) ? g.variants : null,
            });
        }
    }
    return out.sort((a, b) => NAME_COLLATOR.compare(a.name, b.name));
}

// --- Sorting by mode (toggled with R3, per source in the `gamesSortMode` key) ---
// `name` (default) = the current alphabetical order. `recent` = last played, `playtime` = playtime, `added` = recently added (the launcher's
// "first seen" record): the measurable (> 0) games first, descending (ties in the original, alphabetical order), the rest after in the
// original order. The data comes from `get-games-sort-stats` (`{ <favorite-key>: { at, totalMs } }`); the RetroArch ROM set has no per-ROM
// data, it stays sorted by name.
const GAMES_SORT_ORDER = ['name', 'recent', 'playtime', 'added'];

export function nextSortMode(mode) {
    const i = GAMES_SORT_ORDER.indexOf(mode);
    return GAMES_SORT_ORDER[(i + 1) % GAMES_SORT_ORDER.length];
}

export function effectiveSortMode(map, id) {
    const v = map && map[id];
    return GAMES_SORT_ORDER.includes(v) ? v : 'name';
}

// Splits the rows into two groups: `played` (measurable by the mode, sorted) and `rest` (original order). In `name` mode every row stays in
// `rest`. `keyOf(row)` = the row's favorite key.
export function partitionBySortMode(rows, mode, stats, keyOf) {
    if (mode !== 'recent' && mode !== 'playtime' && mode !== 'added') return { played: [], rest: rows };
    const val = (r) => {
        const s = stats && stats[keyOf(r)];
        return s ? Number(mode === 'recent' ? s.at : (mode === 'added' ? s.added : s.totalMs)) || 0 : 0;
    };
    const scored = [];
    const rest = [];
    rows.forEach((r, i) => {
        const v = val(r);
        if (v > 0) scored.push({ r, v, i }); else rest.push(r);
    });
    scored.sort((a, b) => b.v - a.v || a.i - b.i);
    return { played: scored.map((x) => x.r), rest };
}


// The rows of one source by the chosen mode (the `name` mode returns the input unchanged).
export function sortGameRows(rows, mode, stats) {
    const { played, rest } = partitionBySortMode(rows, mode, stats, favoriteKeyOfRow);
    return played.length ? played.concat(rest) : rows;
}

// Linear merge of two arrays already sorted by name (on a tie `a` first).

export function mergeSortedByName(a, b) {
    const out = new Array(a.length + b.length);
    let i = 0;
    let j = 0;
    let k = 0;
    while (i < a.length && j < b.length) out[k++] = NAME_COLLATOR.compare(b[j].name, a[i].name) < 0 ? b[j++] : a[i++];
    while (i < a.length) out[k++] = a[i++];
    while (j < b.length) out[k++] = b[j++];
    return out;
}

// Brings a Steam/GOG/Epic/Amazon/Lutris `type:'game'` row OR an EMULATOR_SOURCES emulator row (ryujinx-game/pcsx2-game/…) into a uniform
// shape for the shared list of the "ALL" view — `favKey`/`launch` carry the existing GAME_SOURCES/EMULATOR_SOURCES `launch()` calls, so
// `selectRootRow()`/`toggleFavoriteFocused()` can handle it generically, regardless of the source.

export function toUnifiedRow(row) {
    if (row.type === 'game') {
        const src = GAME_SOURCE_BY_ID[row.source];
        return {
            type: 'unified', name: row.name, sourceLabel: src?.label || String(row.source).toUpperCase(),
            cover: row.cover || null, favKey: gameRowKey(row), launch: src.launch(row),
        };
    }
    const src = EMULATOR_SOURCE_BY_TYPE[row.type];
    return {
        type: 'unified', name: row.name, sourceLabel: row.badge || src.label, cover: row.cover || null,
        favKey: emulatorRowKey(src, row), launch: src.launch(row),
    };
}

// The merged, name-sorted row list of "ALL" (Steam/GOG/Epic/Amazon/Lutris + every EMULATOR_SOURCES emulator + the loaded RetroArch ROM set).
// MEMOIZED: `filteredGamesRows()` runs on every nav step, a ~16,000 item sort/merge must not. The key is the references of the source arrays
// (every change of `gamesPanelRows` is a NEW array) + the excluded source ids + the grid/list mode. Sorting the small (non-RetroArch) part and
// merging it linearly with the already sorted RetroArch array is cheap.

export function buildUnifiedRows(grid) {
    const hidden = [...gamesHiddenSources].sort().join(',');
    const c = gamesUnifiedCache;
    const sortMode = effectiveSortMode(gamesSortModeMap, 'all');
    if (c && c.rows === gamesPanelRows && c.retro === gamesPanelRetroUnified && c.hidden === hidden && c.grid === grid
        && c.sortMode === sortMode && c.sortStats === gamesSortStats
        && c.hiddenGames === gamesHiddenGames && c.showHidden === gamesShowHidden) {
        return c.unified;
    }
    // ALWAYS the ALL rule, whichever chip is active — the chip row's match counts build this list from another chip too (`chipMatchCounts`),
    // and the memo key has no chip in it: under the active chip's rule ALL kept only that chip's games
    const includeSource = (id) => sourceIncluded('all', gamesHiddenSources, id);
    const gameRows = gamesPanelRows.filter((r) => r.type === 'game' && includeSource(r.source));
    const emulatorRows = EMULATOR_SOURCES
        .filter((s) => includeSource(s.id))
        .flatMap((s) => gamesPanelRows.filter((r) => r.type === s.type));
    const small = [...gameRows, ...emulatorRows]
        .map((r) => ({ ...toUnifiedRow(r), grid }))
        .sort((a, b) => NAME_COLLATOR.compare(a.name, b.name));
    const retro = (includeSource('retro') && gamesPanelRetroUnified) ? gamesPanelRetroUnified : [];
    for (const r of retro) r.grid = grid; // persistent objects — the mode switch is written here
    // `recent`/`playtime`: the measurable games first (sorted), the rest (+ the RetroArch ROM set) by name.
    const { played, rest } = partitionBySortMode(small, sortMode, gamesSortStats, (r) => r.favKey);
    const tail = retro.length ? mergeSortedByName(rest, retro) : rest;
    const ordered = played.length ? played.concat(tail) : tail;
    const unified = (gamesHiddenGames.size && !gamesShowHidden) ? ordered.filter((r) => !isGameFiltered(r.favKey)) : ordered;
    gamesUnifiedCache = {
        rows: gamesPanelRows, retro: gamesPanelRetroUnified, hidden, grid, sortMode, sortStats: gamesSortStats,
        hiddenGames: gamesHiddenGames, showHidden: gamesShowHidden, unified,
    };
    return unified;
}

// The uniform, cover-less LIST branch of the ALL view (`gamesViewMode['all']` = 'list'; for 'grid' `renderGamesPanel()` calls
// `gamesGridHtml()`): every source in alphabetical order (Steam/GOG/Epic/Amazon/Lutris + EMULATOR_SOURCES + the loaded RetroArch ROM set);
// until the RetroArch set is loaded, the per-system summary (`retroSystemsHtml()`) stays below. The `emulatorGamesHtml()` pattern, with a
// per-row source badge (`row.sourceLabel`). `virt` = windowed display (`unifiedSectionHtml`); a windowed `games-retro-list` gets its
// padding fixed by `afterGamesPanelRender()`.

function unifiedGamesListHtml(rows, offset, virt = null) {
    const pinned = favoriteKeySet();
    const items = rows.map((row, j) => {
        const focused = offset + j === gamesPanelFocusIndex ? ' focused' : '';
        const star = row.favKey && pinned.has(row.favKey) ? '★ ' : '';
        const tag = row.sourceDetail ? `${row.sourceLabel} · ${row.sourceDetail}` : row.sourceLabel;
        return safeHtml`<div class="settings-item${focused}">${rawHtml(hiddenMark(row.favKey))}${star}${newMark(row.favKey)}${row.name} ${rawHtml(currentTag(tag))}</div>`;
    });
    return safeHtml`<div class="settings-subhead">${tr('games.allSubhead')}</div>`
        + safeHtml`<div class="settings-list games-retro-list games-all-list"${rawHtml(virtAttrs(virt))}>${rawHtml(items.join(''))}</div>`;
}

// The shared list/grid of "ALL", windowed above the threshold (games-panel-virtual.js `virtualSlice`). `offset` = the flat index of the first
// unified row (`gamesPanelVisibleRows`); with the focus OUTSIDE the section (recent bar / retro list) the window is set to the start / the end.

export function unifiedSectionHtml(unifiedRows, offset) {
    const grid = unifiedRows[0].grid;
    const win = virtualSlice(unifiedRows.length, gamesPanelFocusIndex - offset, grid ? gamesPanelGridCols : 1, grid);
    if (!win) return grid ? gamesGridHtml(unifiedRows, offset) : unifiedGamesListHtml(unifiedRows, offset);
    const slice = unifiedRows.slice(win.start, win.end);
    return grid ? gamesGridHtml(slice, offset + win.start, win.virt) : unifiedGamesListHtml(slice, offset + win.start, win.virt);
}
