// Games panel — rendering: every HTML builder lives here (cover grid `gamesGridHtml`, text lists, the RetroArch system view
// `renderGamesPanelSystemList`, the virtualized windowed render `unifiedSectionHtml`/`virtualWindow`/`virtualPadding`) + the main
// dispatcher `renderGamesPanel`. `filteredGamesRows()`/`buildUnifiedRows()` give the rows of the active filter (memoized for the ~16,000
// item ALL list); the source chips (which exist, which rows a chip shows, their labels) are games-panel-chips.js, the grid / list
// navigation math games-panel-nav.js. The pure helpers (`gridCellLabel`/`gridCellKey`/`isGridRow`/`romAccessWarningHtml`) are exported
// (test/games-panel/games-panel-render.test.js; under Node `GAME_SOURCE_BY_ID`/`EMULATOR_SOURCE_BY_TYPE`/`gameRowKey` come from
// games-panel-sources.js). Background: docs/dev/games-panel.md#the-panel-ui

import { btnGlyph, btnIcon } from '../controller/controller-labels.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { $, emptyState, esc, fileUrl } from '../util.js';
import { gameCoverBadges } from './games-panel-badges.js';
import { availableSources, filteredGamesRows, gamesFilterHtml } from './games-panel-chips.js';
import { scheduleNetworkCoverFetch, scheduleRetroCoverFetch, scheduleUnifiedRetroCoverFetch } from './games-panel-covers.js';
import { gamesFacetFilter, gamesNoMatchNote, isFacetFilterActive } from './games-panel-facets.js';
import { favoriteKeySet } from './games-panel-favorites.js';
import { gamesHiddenSources, gamesNewKeys, hiddenMark, newMark } from './games-panel-filter.js';
import { frameGenRowKey } from './games-panel-frame-gen.js';
import { effectiveViewMode } from './games-panel-nav.js';
import { gamesPanelQuery, gamesSearchBarHtml, isSearchActive, scrollGamesPanelFocus, setGamesPanelShownUnified, systemGamesView } from './games-panel-search.js';
import { EMULATOR_SOURCES, EMULATOR_SOURCE_BY_ID, EMULATOR_SOURCE_BY_TYPE, GAME_SOURCE_BY_ID, gameRowKey } from './games-panel-sources.js';
import { applyVirtPadding, gamesVirtPitchGrid, gamesVirtPitchList, setGamesVirtPitchGrid, setGamesVirtPitchList, unifiedSectionHtml, virtAttrs } from './games-panel-unified.js';
import { applyPendingGamesFocus, gamesPanelFocusIndex, gamesPanelGridCols, gamesPanelLoadOk, gamesPanelRetroUnified, gamesPanelRomAccess, gamesPanelRows, gamesPanelSource, gamesPanelSystem, gamesPanelSystemGames, gamesPanelVisibleRows, gamesViewModeMap, setGamesPanelFocusIndex, setGamesPanelGridCols, setGamesPanelSource, setGamesPanelVisibleRows } from './games-panel.js';

// The panel title: "Games" in the root view, the system's name inside a RetroArch system drill-down (e.g. "RETROARCH › NINTENDO - SUPER
// NINTENDO ENTERTAINMENT SYSTEM") — so it stays visible which system's ROM list is open. Rides on `renderGamesPanelHint()`, which runs on
// every view switch (open, enter/leave a system, language switch).

function renderGamesPanelTitle() {
    const el = $('gamesPanelTitle');
    if (!el) return;
    el.textContent = gamesPanelSystem ? tr('games.systemTitle', { system: gamesPanelSystem }) : tr('games.card');
}

export function renderGamesPanelHint() {
    renderGamesPanelTitle();
    const retroGrid = gamesPanelSystem && effectiveViewMode(gamesViewModeMap, 'retro') === 'grid';
    // With an active (non-empty) search the first back press only clears the search.
    const searchHint = `<span>${btnIcon('view')} ${esc(tr('games.hintSearch'))}</span><span>${btnIcon('menu')} ${esc(tr('games.hintFilters'))}</span>`;
    const closeLabel = gamesPanelQuery ? tr('games.hintClearSearch') : tr('hint.close');
    const backLabel = gamesPanelQuery ? tr('games.hintClearSearch') : tr('hint.back');
    $('gamesPanelHint').innerHTML = gamesPanelSystem ? `
        <span>${retroGrid ? '▲▼◀▶' : '▲▼'} ${esc(tr('hint.nav'))}</span>
        <span>L2 / R2 ${esc(tr('games.hintLetter'))}</span>
        ${searchHint}
        <span>${btnIcon('confirm')} ${esc(tr('bar.launch'))}</span>
        <span>${btnIcon('alt')} ${esc(tr('games.hintDetails'))}</span>
        <span>${btnIcon('alt')} ${esc(tr('games.hintFavoriteHold'))}</span>
        <span>${btnIcon('back')} ${esc(backLabel)}</span>
    ` : `
        <span>▲▼◀▶ ${esc(tr('hint.nav'))}</span>
        ${availableSources().length > 1 ? `<span>L2 / R2 ${esc(tr('games.hintFilter'))}</span>` : ''}
        ${searchHint}
        <span>R3 ${esc(tr('games.hintSort'))}</span>
        <span>${btnIcon('start')} ${esc(tr('games.hintRefresh'))}</span>
        <span>${btnIcon('confirm')} ${esc(tr('games.hintOpenLaunch'))}</span>
        <span>${btnIcon('alt')} ${esc(tr('games.hintDetails'))}</span>
        <span>${btnIcon('alt')} ${esc(tr('games.hintFavoriteHold'))}</span>
        <span>${btnIcon('back')} ${esc(closeLabel)}</span>
    `;
}

// --- Rendering ---

export function renderGamesPanel() {
    if (gamesPanelSystem) {
        renderGamesPanelSystemList();
        return;
    }
    if (!gamesPanelLoadOk) {
        $('gamesPanelContent').innerHTML =
            emptyState(tr('games.listFailed'), `${btnGlyph('back')} ${tr('hint.close').toUpperCase()}`);
        return;
    }
    if (!gamesPanelRows.length) {
        $('gamesPanelContent').innerHTML = emptyState(tr('games.empty'));
        return;
    }

    const sources = availableSources();
    if (!sources.includes(gamesPanelSource)) setGamesPanelSource('all');
    const { gameRows, retroRows, emulatorRows, unifiedRows } = filteredGamesRows();
    const searching = isSearchActive(gamesPanelQuery);
    setGamesPanelShownUnified(unifiedRows);

    // The focus index moves on the flat list [...gameRows, ...unifiedRows, ...retroRows, ...<emulator sections in registry order>]: in the
    // "ALL" view the shared `unifiedRows` list stands in place of `gameRows` (always empty), with any other source filter the grid/list
    // sections (`unifiedRows` is always empty there). The offset of the emulator sections comes from an accumulator.
    const afterGrid = gameRows.length;
    const afterUnified = afterGrid + unifiedRows.length;
    const afterRetro = afterUnified + retroRows.length;
    /** @type {{ id: string, rows: any[], offset: number }[]} */
    const emulatorSections = [];
    let totalRows = afterRetro;
    for (const src of EMULATOR_SOURCES) {
        const rows = emulatorRows[src.id];
        if (!rows || !rows.length) continue;
        emulatorSections.push({ id: src.id, rows, offset: totalRows });
        totalRows += rows.length;
    }
    setGamesPanelVisibleRows([
        ...gameRows, ...unifiedRows, ...retroRows,
        ...emulatorSections.flatMap((sec) => sec.rows),
    ]);
    applyPendingGamesFocus(); // location memory (games-panel.js)
    setGamesPanelFocusIndex(gamesPanelVisibleRows.length
        ? Math.min(gamesPanelFocusIndex, gamesPanelVisibleRows.length - 1) : 0);
    // Every present source is turned off in the filter popup -> the ALL view would stay empty (the chip row and the Square hint are still
    // needed so they can be turned back on).
    const filtering = searching || isFacetFilterActive(gamesFacetFilter);
    const allHiddenNote = (gamesPanelSource === 'all' && !totalRows && gamesHiddenSources.size && !filtering)
        ? emptyState(tr('games.allHiddenEmpty')) : '';
    const searchEmptyNote = (filtering && !totalRows) ? gamesNoMatchNote(searching) : '';
    $('gamesPanelContent').innerHTML =
        (sources.length > 1 ? gamesFilterHtml(sources) : '')
        + gamesSearchBarHtml(totalRows)
        + (searching ? '' : romAccessWarningHtml(gamesPanelRomAccess, gamesPanelSource))
        + allHiddenNote
        + searchEmptyNote
        + (gameRows.length ? (gameRows[0].grid ? gamesGridHtml(gameRows) : gameRowsListHtml(gameRows, 0)) : '')
        + (unifiedRows.length ? unifiedSectionHtml(unifiedRows, afterGrid) : '')
        + (retroRows.length ? retroSystemsHtml(retroRows, afterUnified) : '')
        + emulatorSections.map((sec) => emulatorRowsHtml(sec.id, sec.rows, sec.offset)).join('');
    afterGamesPanelRender();
    if ((gamesPanelSource === 'all' || gamesPanelSource === 'retro') && gamesPanelRetroUnified) scheduleUnifiedRetroCoverFetch();
    // Lazy cover download of the network-downloading emulator grids (registry `networkCover`) — only the section of the ACTIVE source chip is
    // non-empty (per the chip filter of `filteredGamesRows()`).
    for (const sec of emulatorSections) {
        if (EMULATOR_SOURCE_BY_ID[sec.id].networkCover) scheduleNetworkCoverFetch(sec.id, sec.rows, sec.offset);
    }
}

// Warning about flatpak emulator ROM folders the sandbox does not see: all of them in "ALL", only its own on an emulator's chip; not
// focusable (does not shift the flat list's indexes).
export function romAccessWarningHtml(hidden, source) {
    const list = (Array.isArray(hidden) ? hidden : []).filter((h) => source === 'all' || h.source === source);
    if (!list.length) return '';
    const lines = list.map((h) => `<div>⚠ ${esc(tr('games.romAccessHidden', { name: h.name, dir: h.dir }))}</div>`);
    return `<div class="games-rom-access-warn">${lines.join('')}`
        + `<div class="games-rom-access-hint">${esc(tr('games.romAccessHint'))}</div></div>`;
}

// Source badge/favorite key of `gamesGridHtml()` — besides the 'game' (Steam/Heroic/Lutris, `GAME_SOURCE_BY_ID`) and 'favorite' rows it also
// recognizes the `EMULATOR_SOURCES` rows (Ryujinx, PCSX2, RPCS3, PPSSPP, …) AND the `'unified'` rows of the "ALL" view (`toUnifiedRow()`
// already carries the `sourceLabel`/`favKey` field), with the `${keyPrefix}-${row[idField]}` pattern already proven in
// `toggleFavoriteFocused()`.

export function gridCellLabel(row) {
    if (row.type === 'unified' || row.type === 'favorite') return row.sourceLabel;
    if (row.type === 'game') return GAME_SOURCE_BY_ID[row.source]?.label || String(row.source).toUpperCase();
    const src = EMULATOR_SOURCE_BY_TYPE[row.type];
    return row.badge || (src ? src.label : '');
}

export function gridCellKey(row) {
    if (row.type === 'unified') return row.favKey;
    if (row.type === 'favorite') return row.key;
    if (row.type === 'game') return gameRowKey(row);
    const src = EMULATOR_SOURCE_BY_TYPE[row.type];
    return src ? `${src.keyPrefix}-${row[src.idField]}` : null;
}

// Is a `gamesPanelVisibleRows` row rendered as a grid cell (not a list row) — `nGames` of `handleGamesPanelInput()` uses it to decide the
// column/row navigation of `gridNavIndex()`. Reads the `row.grid` field set at render time by `filteredGamesRows()`: 'game'/'favorite'/an
// `EMULATOR_SOURCES` row is a grid by default (`row.grid !== false`), 'unified' (ALL) a list by default (`row.grid === true`), everything
// else (the retro-system summary) is never a grid.

export function isGridRow(row) {
    if (row.type === 'unified') return row.grid === true;
    if (row.type === 'game' || row.type === 'favorite') return row.grid !== false;
    if (EMULATOR_SOURCE_BY_TYPE[row.type]) return row.grid !== false;
    return false;
}

export function gamesGridHtml(gameRows, offset = 0, virt = null) {
    const pinned = favoriteKeySet();
    const cells = gameRows.map((row, i) => {
        const focused = offset + i === gamesPanelFocusIndex ? ' focused' : '';
        const srcLabel = gridCellLabel(row);
        const key = gridCellKey(row);
        const isPinned = row.type === 'favorite' || (!!key && pinned.has(key));
        const hiddenCls = hiddenMark(key) ? ' game-cell-hidden' : '';
        const isNew = !!key && gamesNewKeys.has(key);
        const inner = row.cover
            ? `<img src="${fileUrl(row.cover)}" alt="" loading="lazy" decoding="async">`
            : `<div class="game-cell-noart">${esc(row.name)}</div>`;
        return `<div class="game-cell${focused}${hiddenCls}" data-name="${esc(row.name)}" role="button" aria-label="${esc(`${row.name} (${srcLabel})`)}">`
            + inner
            + (isPinned ? '<span class="game-cell-pin">★</span>' : '') + gameCoverBadges(frameGenRowKey(row, key))
            + (isNew ? `<span class="game-cell-new">${esc(tr('games.newBadge'))}</span>` : '')
            + `<span class="game-cell-source">${esc(srcLabel)}</span>`
            + `<span class="game-cell-title">${esc(row.name)}</span>`
            + `</div>`;
    });
    return `<div class="games-grid"${virtAttrs(virt)}>${cells.join('')}</div>`;
}

// The list-mode counterpart of `gamesGridHtml()` — for the 'game' (Steam/GOG/Epic/Amazon/Lutris, in a single-source view) AND 'favorite'
// (★ FAVORITE filter) rows, if `gamesViewMode` sets 'list' for that source. Without a cover, star+name — uses the SAME favorite recognition as
// the grid branch through `gridCellKey()`, so the "★" marker is consistent between the two views.

function gameRowsListHtml(rows, offset) {
    const pinned = favoriteKeySet();
    const items = rows.map((row, j) => {
        const focused = offset + j === gamesPanelFocusIndex ? ' focused' : '';
        const key = gridCellKey(row);
        const isPinned = row.type === 'favorite' || (!!key && pinned.has(key));
        return `<div class="settings-item${focused}">${hiddenMark(key)}${isPinned ? '★ ' : ''}${esc(newMark(key))}${esc(row.name)}</div>`;
    });
    return `<div class="settings-list games-retro-list">${items.join('')}</div>`;
}

function retroSystemsHtml(retroRows, offset) {
    const rows = retroRows.map((row, j) => {
        const focused = offset + j === gamesPanelFocusIndex ? ' focused' : '';
        return `<div class="settings-item${focused}"><span class="bt-name">${esc(row.system)}</span> ${currentTag(`${row.count} ROM`, { paren: true })}</div>`;
    });
    return `<div class="settings-subhead">${esc(tr('games.retroSubhead'))}</div>`
        + `<div class="settings-list games-retro-list">${rows.join('')}</div>`;
}

// Shared row renderer for the emulator launchers listed ONE BY ONE in the root view, WITHOUT a drill-down (ONLY RetroArch gets an intermediate
// "N games" drill-down: `renderGamesPanelSystemList`). `keyPrefix`/`idField`/`subheadKey` come from `EMULATOR_SOURCES` (RPCS3's favorite key
// is `row.titleId`, the others' `row.id`); the renderer of one source's OWN chip view, called through `emulatorSourceHtml(id, rows, offset)`.

function emulatorGamesHtml(rows, offset, keyPrefix, idField, subheadKey) {
    const pinned = favoriteKeySet();
    const items = rows.map((row, j) => {
        const focused = offset + j === gamesPanelFocusIndex ? ' focused' : '';
        const key = `${keyPrefix}-${row[idField]}`;
        const star = pinned.has(key) ? '★ ' : '';
        return `<div class="settings-item${focused}">${hiddenMark(key)}${star}${esc(newMark(key))}${esc(row.name)}</div>`;
    });
    return `<div class="settings-subhead">${esc(tr(subheadKey))}</div>`
        + `<div class="settings-list games-retro-list">${items.join('')}</div>`;
}

function emulatorSourceHtml(id, rows, offset) {
    const src = EMULATOR_SOURCE_BY_ID[id];
    return emulatorGamesHtml(rows, offset, src.keyPrefix, src.idField, src.subheadKey);
}

// Decides by the `row.grid` set in `filteredGamesRows()` (`gamesViewMode` config key): cover grid (`gamesGridHtml()`) or text list
// (`emulatorSourceHtml()`). `rows` is never empty when called here (`renderGamesPanel()` guards with `.length`). This is the ONLY place where
// `renderGamesPanel()` renders the individual emulator sections.

function emulatorRowsHtml(id, rows, offset) {
    return rows[0].grid ? gamesGridHtml(rows, offset) : emulatorSourceHtml(id, rows, offset);
}

// The lazy, windowed download of the missing covers of the Ryujinx/PCSX2/Dolphin/DuckStation cover grid is done by
// `scheduleNetworkCoverFetch()`/`fetchVisibleNetworkCovers()` (above), called from the tail of `renderGamesPanel()`

// ONLY the renderer of the RetroArch system ROM list (drill-down) — cover grid OR text list per `gamesViewMode.retro`. In grid mode there is
// no source badge; a missing cover gets `.game-cell-noart` (the `cover` comes from local discovery or the patch of a
// `scheduleRetroCoverFetch()` batch). List mode has no cover, so scheduling the download is skipped too.

export function renderGamesPanelSystemList() {
    if (!gamesPanelSystemGames.length) {
        $('gamesPanelContent').innerHTML =
            emptyState(tr('games.emptyList'), `${btnGlyph('back')} ${tr('hint.back').toUpperCase()}`);
        return;
    }
    const pinned = favoriteKeySet();
    // With an active search the filtered view (`systemGamesView`) — the focus index moves on it too.
    const view = systemGamesView();
    const bar = gamesSearchBarHtml(view.length);
    if (!view.length) {
        $('gamesPanelContent').innerHTML =
            bar + gamesNoMatchNote(isSearchActive(gamesPanelQuery));
        return;
    }
    if (gamesPanelFocusIndex > view.length - 1) setGamesPanelFocusIndex(view.length - 1);
    if (effectiveViewMode(gamesViewModeMap, 'retro') === 'list') {
        const items = view.map((g, i) => {
            const focused = i === gamesPanelFocusIndex ? ' focused' : '';
            const key = retroarchEntryKey(gamesPanelSystem, g.label);
            const star = pinned.has(key) ? '★ ' : '';
            return `<div class="settings-item${focused}">${hiddenMark(key)}${star}${esc(g.label)}</div>`;
        });
        $('gamesPanelContent').innerHTML = `${bar}<div class="settings-list games-retro-list">${items.join('')}</div>`;
        afterGamesPanelRender();
        return;
    }
    const cells = view.map((g, i) => {
        const focused = i === gamesPanelFocusIndex ? ' focused' : '';
        const key = retroarchEntryKey(gamesPanelSystem, g.label);
        const isPinned = pinned.has(key);
        const hiddenCls = hiddenMark(key) ? ' game-cell-hidden' : '';
        const inner = g.cover
            ? `<img src="${fileUrl(g.cover)}" alt="" loading="lazy" decoding="async">`
            : `<div class="game-cell-noart">${esc(g.label)}</div>`;
        return `<div class="game-cell${focused}${hiddenCls}" data-name="${esc(g.label)}">`
            + inner
            + (isPinned ? '<span class="game-cell-pin">★</span>' : '') + gameCoverBadges(g.path ? retroarchRomKey(g.path) : '')
            + `<span class="game-cell-title">${esc(g.label)}</span>`
            + `</div>`;
    });
    $('gamesPanelContent').innerHTML = `${bar}<div class="games-grid">${cells.join('')}</div>`;
    afterGamesPanelRender();
    scheduleRetroCoverFetch();
}

// After rendering: measure the cover grid's column count (decided by CSS auto-fill) + scroll the focused item into view.

function afterGamesPanelRender() {
    requestAnimationFrame(() => {
        const grid = /** @type {HTMLElement|null} */ (document.querySelector('#gamesPanelContent .games-grid'));
        if (grid) {
            // Broken / missing cover -> title placeholder (like the launcher tiles' FALLBACK_ICON).
            /** @type {NodeListOf<HTMLImageElement>} */ (grid.querySelectorAll('.game-cell > img')).forEach((img) => {
                const swap = () => {
                    const div = document.createElement('div');
                    div.className = 'game-cell-noart';
                    div.textContent = /** @type {HTMLElement|null} */ (img.closest('.game-cell'))?.dataset.name || '';
                    img.replaceWith(div);
                };
                img.addEventListener('error', swap, { once: true });
                if (img.complete && img.naturalWidth === 0) swap(); // already failed before the listener
            });
            const cells = /** @type {NodeListOf<HTMLElement>} */ (grid.querySelectorAll('.game-cell'));
            if (cells.length) {
                const top0 = cells[0].offsetTop;
                let cols = 0;
                for (const cell of cells) {
                    if (cell.offsetTop !== top0) break;
                    cols++;
                }
                setGamesPanelGridCols(Math.max(1, cols));
                // Windowed grid (see `unifiedSectionHtml`): measure the row height, (re)compute the padding of the skipped rows with the measured value.
                if (grid.dataset.virt) {
                    const c = gamesPanelGridCols;
                    if (cells.length > c) {
                        const pitch = cells[c].offsetTop - cells[0].offsetTop;
                        if (pitch > 0) setGamesVirtPitchGrid(pitch);
                    }
                    applyVirtPadding(grid, c, gamesVirtPitchGrid);
                }
            }
        }
        const virtList = /** @type {HTMLElement|null} */ (document.querySelector('#gamesPanelContent .games-all-list[data-virt]'));
        if (virtList) {
            const items = /** @type {NodeListOf<HTMLElement>} */ (virtList.querySelectorAll('.settings-item'));
            if (items.length > 1) {
                const pitch = items[1].offsetTop - items[0].offsetTop;
                if (pitch > 0) setGamesVirtPitchList(pitch);
            }
            applyVirtPadding(virtList, 1, gamesVirtPitchList);
        }
        scrollGamesPanelFocus(); // games-panel-search.js: clear of the sticky bars, the first row with the chip row
    });
}
