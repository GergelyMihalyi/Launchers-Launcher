// Games panel — the HTML of the root view's sections: the cover grid (`gamesGridHtml` + its pure helpers `gridCellLabel` /
// `isGridRow`; the ★ key is `favoriteKeyOfRow`), the list-mode rows, the RetroArch system rows and the per-emulator sections (`emulatorRowsHtml`). `renderGamesPanel()`
// (games-panel-render.js) puts them together. The pure helpers are tested in test/games-panel/games-panel-cells.test.js. Background:
// docs/dev/games-panel.md#the-panel-ui

import { currentTag, tr } from '../i18n/i18n.js';
import { fileUrl, safeHtml, rawHtml } from '../util.js';
import { gameCoverBadges } from './games-panel-badges.js';
import { favoriteKeySet } from './games-panel-favorites.js';
import { gamesNewKeys, hiddenMark, newMark } from './games-panel-filter.js';
import { frameGenRowKey } from './games-panel-frame-gen.js';
import { EMULATOR_SOURCE_BY_ID, EMULATOR_SOURCE_BY_TYPE, GAME_SOURCE_BY_ID, emulatorRowKey, favoriteKeyOfRow } from './games-panel-sources.js';
import { virtAttrs } from './games-panel-virtual.js';
import { gamesPanelFocusIndex } from './games-panel.js';

// Source badge of `gamesGridHtml()` — besides the 'game' (Steam/Heroic/Lutris, `GAME_SOURCE_BY_ID`) and 'favorite' rows it also recognizes
// the `EMULATOR_SOURCES` rows (Ryujinx, PCSX2, RPCS3, PPSSPP, …) AND the `'unified'` rows of the "ALL" view (`toUnifiedRow()` already
// carries the `sourceLabel` field).

export function gridCellLabel(row) {
    if (row.type === 'unified' || row.type === 'favorite') return row.sourceLabel;
    if (row.type === 'game') return GAME_SOURCE_BY_ID[row.source]?.label || String(row.source).toUpperCase();
    const src = EMULATOR_SOURCE_BY_TYPE[row.type];
    return row.badge || (src ? src.label : '');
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
        const key = favoriteKeyOfRow(row);
        const isPinned = row.type === 'favorite' || (!!key && pinned.has(key));
        const hiddenCls = hiddenMark(key) ? ' game-cell-hidden' : '';
        const isNew = !!key && gamesNewKeys.has(key);
        const inner = row.cover
            ? safeHtml`<img src="${fileUrl(row.cover)}" alt="" loading="lazy" decoding="async">`
            : safeHtml`<div class="game-cell-noart">${row.name}</div>`;
        return safeHtml`<div class="game-cell${focused}${hiddenCls}" data-name="${row.name}" role="button" aria-label="${`${row.name} (${srcLabel})`}">`
            + inner
            + (isPinned ? '<span class="game-cell-pin">★</span>' : '') + gameCoverBadges(frameGenRowKey(row, key))
            + (isNew ? safeHtml`<span class="game-cell-new">${tr('games.newBadge')}</span>` : '')
            + safeHtml`<span class="game-cell-source">${srcLabel}</span>`
            + safeHtml`<span class="game-cell-title">${row.name}</span>`
            + `</div>`;
    });
    return safeHtml`<div class="games-grid"${rawHtml(virtAttrs(virt))}>${rawHtml(cells.join(''))}</div>`;
}

// The list-mode counterpart of `gamesGridHtml()` — for the 'game' (Steam/GOG/Epic/Amazon/Lutris, in a single-source view) AND 'favorite'
// (★ FAVORITE filter) rows, if `gamesViewMode` sets 'list' for that source. Without a cover, star+name — uses the SAME favorite recognition as
// the grid branch through `favoriteKeyOfRow()`, so the "★" marker is consistent between the two views.

export function gameRowsListHtml(rows, offset) {
    const pinned = favoriteKeySet();
    const items = rows.map((row, j) => {
        const focused = offset + j === gamesPanelFocusIndex ? ' focused' : '';
        const key = favoriteKeyOfRow(row);
        const isPinned = row.type === 'favorite' || (!!key && pinned.has(key));
        return safeHtml`<div class="settings-item${focused}">${rawHtml(hiddenMark(key))}${isPinned ? '★ ' : ''}${newMark(key)}${row.name}</div>`;
    });
    return safeHtml`<div class="settings-list games-retro-list">${rawHtml(items.join(''))}</div>`;
}

export function retroSystemsHtml(retroRows, offset) {
    const rows = retroRows.map((row, j) => {
        const focused = offset + j === gamesPanelFocusIndex ? ' focused' : '';
        return safeHtml`<div class="settings-item${focused}"><span class="bt-name">${row.system}</span> ${rawHtml(currentTag(`${row.count} ROM`, { paren: true }))}</div>`;
    });
    return safeHtml`<div class="settings-subhead">${tr('games.retroSubhead')}</div>`
        + safeHtml`<div class="settings-list games-retro-list">${rawHtml(rows.join(''))}</div>`;
}

// Shared row renderer for the emulator launchers listed ONE BY ONE in the root view, WITHOUT a drill-down (ONLY RetroArch gets an intermediate
// "N games" drill-down: `renderGamesPanelSystemList`). The key (`emulatorRowKey`) and `subheadKey` come from `EMULATOR_SOURCES` (RPCS3's favorite key
// is `row.titleId`, the others' `row.id`); the renderer of one source's OWN chip view, called through `emulatorSourceHtml(id, rows, offset)`.

function emulatorGamesHtml(rows, offset, src) {
    const pinned = favoriteKeySet();
    const items = rows.map((row, j) => {
        const focused = offset + j === gamesPanelFocusIndex ? ' focused' : '';
        const key = emulatorRowKey(src, row);
        const star = pinned.has(key) ? '★ ' : '';
        return safeHtml`<div class="settings-item${focused}">${rawHtml(hiddenMark(key))}${star}${newMark(key)}${row.name}</div>`;
    });
    return safeHtml`<div class="settings-subhead">${tr(src.subheadKey)}</div>`
        + safeHtml`<div class="settings-list games-retro-list">${rawHtml(items.join(''))}</div>`;
}

function emulatorSourceHtml(id, rows, offset) {
    return emulatorGamesHtml(rows, offset, EMULATOR_SOURCE_BY_ID[id]);
}

// Decides by the `row.grid` set in `filteredGamesRows()` (`gamesViewMode` config key): cover grid (`gamesGridHtml()`) or text list
// (`emulatorSourceHtml()`). `rows` is never empty when called here (`renderGamesPanel()` guards with `.length`). This is the ONLY place where
// `renderGamesPanel()` renders the individual emulator sections.

export function emulatorRowsHtml(id, rows, offset) {
    return rows[0].grid ? gamesGridHtml(rows, offset) : emulatorSourceHtml(id, rows, offset);
}
