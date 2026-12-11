// Games panel — rendering: the main dispatcher `renderGamesPanel` (puts the root view's sections together — their HTML is
// games-panel-cells.js), the RetroArch system view `renderGamesPanelSystemList`, the title + hint row, and the after-render measuring
// (`afterGamesPanelRender`: grid columns, the virtual window's row pitch, broken covers). `filteredGamesRows()`/`buildUnifiedRows()` give
// the rows of the active filter (memoized for the ~16,000 item ALL list); the source chips (which exist, which rows a chip shows, their
// labels) are games-panel-chips.js, the grid / list navigation math games-panel-nav.js, the windowed render of the ALL list
// (`unifiedSectionHtml`) games-panel-unified.js, the window itself (`virtualSlice` — the system list uses it too) games-panel-virtual.js. The pure `romAccessWarningHtml` is exported
// (test/games-panel/games-panel-render.test.js). Background: docs/dev/games-panel.md#the-panel-ui

import { retroarchEntryKey, retroarchRomKey } from '../../shared/game-key.js';
import { btnGlyph, btnIcon } from '../controller/controller-labels.js';
import { tr } from '../i18n/i18n.js';
import { $, emptyState, fileUrl, loadingBlock, safeHtml, rawHtml } from '../util.js';
import { gameCoverBadges } from './games-panel-badges.js';
import { emulatorRowsHtml, gameRowsListHtml, gamesGridHtml, retroSystemsHtml } from './games-panel-cells.js';
import { availableSources, filteredGamesRows, gamesFilterHtml } from './games-panel-chips.js';
import { backgroundSourceLoading } from './games-panel-data.js';
import { scheduleNetworkCoverFetch, scheduleRetroCoverFetch, scheduleUnifiedRetroCoverFetch } from './games-panel-covers.js';
import { gamesFacetFilter, gamesNoMatchNote, isFacetFilterActive } from './games-panel-facets.js';
import { favoriteKeySet } from './games-panel-favorites.js';
import { gamesHiddenSources, hiddenMark } from './games-panel-filter.js';
import { effectiveViewMode } from './games-panel-nav.js';
import { gamesPanelQuery, gamesSearchBarHtml, isSearchActive, scrollGamesPanelFocus, setGamesPanelShownUnified, systemGamesView } from './games-panel-search.js';
import { EMULATOR_SOURCES, EMULATOR_SOURCE_BY_ID } from './games-panel-sources.js';
import { unifiedSectionHtml } from './games-panel-unified.js';
import {
    applyVirtPadding, gamesVirtPitchGrid, gamesVirtPitchList, setGamesVirtPitchGrid, setGamesVirtPitchList, virtAttrs, virtualSlice,
} from './games-panel-virtual.js';
import {
    applyPendingGamesFocus, gamesPanelFocusIndex, gamesPanelGridCols, gamesPanelLoadOk, gamesPanelRetroUnified, gamesPanelRomAccess,
    gamesPanelRows, gamesPanelSource, gamesPanelSystem, gamesPanelSystemGames, gamesPanelVisibleRows, gamesViewModeMap,
    setGamesPanelFocusIndex, setGamesPanelGridCols, setGamesPanelSource, setGamesPanelVisibleRows,
} from './games-panel.js';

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
    const searchHint = safeHtml`<span>${rawHtml(btnIcon('view'))} ${tr('games.hintSearch')}</span><span>${rawHtml(btnIcon('menu'))} ${tr('games.hintFilters')}</span>`;
    const closeLabel = gamesPanelQuery ? tr('games.hintClearSearch') : tr('hint.close');
    const backLabel = gamesPanelQuery ? tr('games.hintClearSearch') : tr('hint.back');
    $('gamesPanelHint').innerHTML = gamesPanelSystem ? safeHtml`
        <span>${retroGrid ? '▲▼◀▶' : '▲▼'} ${tr('hint.nav')}</span>
        <span>L2 / R2 ${tr('games.hintLetter')}</span>
        ${rawHtml(searchHint)}
        <span>${rawHtml(btnIcon('confirm'))} ${tr('bar.launch')}</span>
        <span>${rawHtml(btnIcon('alt'))} ${tr('games.hintDetails')}</span>
        <span>${rawHtml(btnIcon('alt'))} ${tr('games.hintFavoriteHold')}</span>
        <span>${rawHtml(btnIcon('back'))} ${backLabel}</span>
    ` : safeHtml`
        <span>▲▼◀▶ ${tr('hint.nav')}</span>
        ${rawHtml(availableSources().length > 1 ? safeHtml`<span>L2 / R2 ${tr('games.hintFilter')}</span>` : '')}
        ${rawHtml(searchHint)}
        <span>R3 ${tr('games.hintSort')}</span>
        <span>${rawHtml(btnIcon('start'))} ${tr('games.hintRefresh')}</span>
        <span>${rawHtml(btnIcon('confirm'))} ${tr('games.hintOpenLaunch')}</span>
        <span>${rawHtml(btnIcon('alt'))} ${tr('games.hintDetails')}</span>
        <span>${rawHtml(btnIcon('alt'))} ${tr('games.hintFavoriteHold')}</span>
        <span>${rawHtml(btnIcon('back'))} ${closeLabel}</span>
    `;
}

// --- Rendering ---

export function renderGamesPanel() {
    if (gamesPanelSystem) {
        renderGamesPanelSystemList();
        return;
    }
    // The two screens without rows: nothing is focusable (✕ / □ there acted on the rows of the last list shown).
    if (!gamesPanelLoadOk || !gamesPanelRows.length) setGamesPanelVisibleRows([]);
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
        + (!totalRows && backgroundSourceLoading(gamesPanelSource) ? loadingBlock() : '') // a chip waiting for its background list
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
    const lines = list.map((h) => safeHtml`<div>⚠ ${tr('games.romAccessHidden', { name: h.name, dir: h.dir })}</div>`);
    return safeHtml`<div class="games-rom-access-warn">${rawHtml(lines.join(''))}`
        + safeHtml`<div class="games-rom-access-hint">${tr('games.romAccessHint')}</div></div>`;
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
    // A long system (SNES: ~4,500 ROMs) is windowed around the focus like the ALL list — it was drawn whole on every nav step.
    const asList = effectiveViewMode(gamesViewModeMap, 'retro') === 'list';
    const win = virtualSlice(view.length, gamesPanelFocusIndex, gamesPanelGridCols, !asList);
    const first = win ? win.start : 0;
    const shown = win ? view.slice(win.start, win.end) : view;
    const virt = rawHtml(virtAttrs(win && win.virt));
    if (asList) {
        const items = shown.map((g, j) => {
            const focused = first + j === gamesPanelFocusIndex ? ' focused' : '';
            const key = retroarchEntryKey(gamesPanelSystem, g.label);
            const star = pinned.has(key) ? '★ ' : '';
            return safeHtml`<div class="settings-item${focused}">${rawHtml(hiddenMark(key))}${star}${g.label}</div>`;
        });
        $('gamesPanelContent').innerHTML = safeHtml`${rawHtml(bar)}<div class="settings-list games-retro-list"${virt}>${rawHtml(items.join(''))}</div>`;
        afterGamesPanelRender();
        return;
    }
    const cells = shown.map((g, j) => {
        const focused = first + j === gamesPanelFocusIndex ? ' focused' : '';
        const key = retroarchEntryKey(gamesPanelSystem, g.label);
        const isPinned = pinned.has(key);
        const hiddenCls = hiddenMark(key) ? ' game-cell-hidden' : '';
        const inner = g.cover
            ? safeHtml`<img src="${fileUrl(g.cover)}" alt="" loading="lazy" decoding="async">`
            : safeHtml`<div class="game-cell-noart">${g.label}</div>`;
        return safeHtml`<div class="game-cell${focused}${hiddenCls}" data-name="${g.label}">`
            + inner
            + (isPinned ? '<span class="game-cell-pin">★</span>' : '') + gameCoverBadges(g.path ? retroarchRomKey(g.path) : '')
            + safeHtml`<span class="game-cell-title">${g.label}</span>`
            + `</div>`;
    });
    $('gamesPanelContent').innerHTML = safeHtml`${rawHtml(bar)}<div class="games-grid"${virt}>${rawHtml(cells.join(''))}</div>`;
    afterGamesPanelRender();
    scheduleRetroCoverFetch();
}

// A broken / missing cover → the title placeholder (like the launcher tiles' FALLBACK_ICON). ONE capture listener on the panel (`error`
// does not bubble), wired before the first cover can fail — the grid is redrawn on every nav step, a listener per image was ~240 a step.
let gamesCoverFallbackWired = false;
function wireGamesCoverFallback() {
    const content = $('gamesPanelContent');
    if (gamesCoverFallbackWired || !content) return;
    gamesCoverFallbackWired = true;
    content.addEventListener('error', (e) => {
        const img = e.target;
        if (!(img instanceof HTMLImageElement) || !img.matches('.game-cell > img')) return;
        const div = document.createElement('div');
        div.className = 'game-cell-noart';
        div.textContent = /** @type {HTMLElement|null} */ (img.closest('.game-cell'))?.dataset.name || '';
        img.replaceWith(div);
    }, true);
}

// After rendering: measure the cover grid's column count (decided by CSS auto-fill) + scroll the focused item into view.

function afterGamesPanelRender() {
    wireGamesCoverFallback();
    requestAnimationFrame(() => {
        const grid = /** @type {HTMLElement|null} */ (document.querySelector('#gamesPanelContent .games-grid'));
        if (grid) {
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
        const virtList = /** @type {HTMLElement|null} */ (document.querySelector('#gamesPanelContent .games-retro-list[data-virt]'));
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
