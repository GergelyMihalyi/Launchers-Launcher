// The Games panel's filter popup (△ Triangle): the facet filter (platform / genre / players / not played yet — its state and matching:
// games-panel-facets.js), which launchers appear in the ALL view (`gamesHiddenSources` config key) and the hidden games (`hiddenGames`). The
// popup uses the shared `createOverlay` (renderer/util.js). Background: docs/dev/games-panel.md#filters-platform-genre-players-not-played-yet

import { BTN, edge, edgeRepeat, navList, stepIndex } from '../controller/controller-edge.js';
import { btnIcon } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { settingsSwitch } from '../settings/settings-toggle.js';
import { $, createOverlay, esc, safeHtml } from '../util.js';
import { filterChipLabel, filterableSources, filteredGamesRows } from './games-panel-chips.js';
import { FACET_FILTER_NONE, currentFacetFilter, facetCounts, facetOptions, facetValueLabel, gamesFacetData, gamesFacetFilter, isFacetFilterActive, storeGamesFacetFilter } from './games-panel-facets.js';
import { renderGamesPanel } from './games-panel-render.js';
import { gamesPanel, gamesPanelRetroUnified, gamesPanelSource, gamesPanelSystem, gamesPanelSystemGames, gamesSortStats, setGamesPanelFocusIndex, setGamesPanelPendingFocusKey } from './games-panel.js';

// Source filter popup (△ Triangle): which launchers should NOT appear in the ALL (mixed) view. Only narrows the ALL aggregation — the source's
// own chip (L2/R2 cycle) and the "Open games" quick-menu row still reach it. Persistent (`gamesHiddenSources` config key).
export let gamesHiddenSources = new Set();
/** @param {typeof gamesHiddenSources} v */
export function setGamesHiddenSources(v) { gamesHiddenSources = v; }

// Individually hidden games (`hiddenGames` config key: favorite keys). The Set is ALWAYS recreated on change (the ALL list's memo watches
// identity). `gamesShowHidden` = whether the panel should show the hidden ones (marked) in this run — needed for restoring.
export let gamesHiddenGames = new Set();
/** @param {typeof gamesHiddenGames} v */
export function setGamesHiddenGames(v) { gamesHiddenGames = v; }
export let gamesShowHidden = false;

// "NEW" badge: the keys of the games that appeared in the last 7 days and were not launched yet (main's `note-games-seen` response).
// Recreated on change, like `gamesHiddenGames`.
export let gamesNewKeys = new Set();
/** @param {typeof gamesNewKeys} v */
export function setGamesNewKeys(v) { gamesNewKeys = v; }

/** The "NEW" marker (prefix) in the list — only if the key is among the fresh games. */
export function newMark(key) {
    return key && gamesNewKeys.has(key) ? `${tr('games.newBadge')} · ` : '';
}

/** Is the game with this key hidden in the current view ("show hidden" overrides it). */
export function isGameFiltered(key) {
    return !gamesShowHidden && !!key && gamesHiddenGames.has(key);
}

/** The hidden-game marker in the lists (only visible with "show hidden"). */
export function hiddenMark(key) {
    return gamesShowHidden && key && gamesHiddenGames.has(key) ? '🚫 ' : '';
}

/** Takes over main's list (boot load + the `hidden-games-changed` echo) — the details view can hide a game WITHOUT the Games panel ever
 *  having loaded its data (the sidebar layout's games view), and `toggleGameHidden` writes the WHOLE list back: an unloaded empty Set would
 *  wipe the stored ones. The Set is only recreated when the content differs (the ALL list's memo watches identity). */
export function applyHiddenGamesFromMain(list) {
    if (!Array.isArray(list)) return;
    const next = new Set(list.filter((k) => typeof k === 'string' && k));
    if (next.size === gamesHiddenGames.size && [...next].every((k) => gamesHiddenGames.has(k))) return;
    gamesHiddenGames = next;
}

/** Hides / restores a game; `true` = hidden now. Persists + redraws. */
export function toggleGameHidden(key) {
    if (!key) return false;
    const next = new Set(gamesHiddenGames);
    const wasHidden = next.delete(key);
    if (!wasHidden) next.add(key);
    gamesHiddenGames = next;
    window.launcher.setPref('hiddenGames', [...next]);
    return !wasHidden;
}

// --- The filter popup (△ Triangle) ---
// A standalone overlay (`#gamesFilterOverlay`) ABOVE the Games panel — the `renderer/launcher-install.js` pattern (a nested popup inside an
// already open overlay). Rows (`gamesFilterRowList`): the facet values (◀▶ steps, ✕ steps on wrapping), "not played yet" (✕ / ◀▶), clear
// all; in the root view also the launchers of ALL; "show hidden games" when there is one. A value lists only what a game of the current
// chip has under the other filters, with its count (`facetCounts` — recounted on open, on every change and when main's data arrives).
/** @type {GamesFilterRow[]} */
export let gamesFilterRows = [];
export let gamesFilterFocusIndex = 0;
/** @param {typeof gamesFilterFocusIndex} v */
export function setGamesFilterFocusIndex(v) { gamesFilterFocusIndex = v; }
let gamesFilterCounts = null;

const FACET_DIMS = ['platform', 'genre', 'players'];

/** @typedef {{ kind: 'facet'|'unplayed'|'clear'|'source'|'showHidden', dim?: string, id?: string }} GamesFilterRow */

/**
 * The popup's rows. `system` = in the RetroArch drill-down (no platform, no launchers). Pure.
 * @returns {GamesFilterRow[]}
 */
export function gamesFilterRowList({ system, active, sources, hiddenGames }) {
    /** @type {GamesFilterRow[]} */
    const rows = FACET_DIMS.filter((dim) => !(system && dim === 'platform')).map((dim) => ({ kind: 'facet', dim }));
    rows.push({ kind: 'unplayed' });
    if (active) rows.push({ kind: 'clear' });
    if (!system && sources.length > 1) rows.push(...sources.map((id) => ({ kind: 'source', id })));
    if (hiddenGames) rows.push({ kind: 'showHidden' });
    return rows;
}

/** The rows the counts run on: the current chip's (or the drill-down's) list without the facet filter — the RetroArch summary as its ROMs. */
function facetUniverseRows() {
    if (gamesPanelSystem) return gamesPanelSystemGames;
    const res = filteredGamesRows(gamesPanelSource, FACET_FILTER_NONE);
    const rows = [...res.gameRows, ...res.unifiedRows, ...Object.values(res.emulatorRows).flat()];
    if (res.retroRows.length && gamesPanelRetroUnified) {
        const systems = new Set(res.retroRows.map((r) => r.system));
        for (const r of gamesPanelRetroUnified) if (systems.has(r.retroSystem)) rows.push(r);
    }
    return rows;
}

/** Recount + rebuild the rows (the focus stays on the same kind of row) + redraw. */
export function refreshGamesFilterPopup() {
    gamesFilterCounts = facetCounts(facetUniverseRows(), currentFacetFilter(), gamesFacetData, gamesSortStats, gamesPanelSystem || undefined);
    const focused = gamesFilterRows[gamesFilterFocusIndex];
    gamesFilterRows = gamesFilterRowList({
        system: !!gamesPanelSystem, active: isFacetFilterActive(currentFacetFilter()), sources: filterableSources(),
        hiddenGames: gamesHiddenGames.size > 0,
    });
    const same = focused ? gamesFilterRows.findIndex((r) => r.kind === focused.kind && r.dim === focused.dim && r.id === focused.id) : -1;
    gamesFilterFocusIndex = same >= 0 ? same : Math.min(gamesFilterFocusIndex, gamesFilterRows.length - 1);
    renderGamesFilter();
}

// The filter popup — lifecycle on the shared `createOverlay` (renderer/util.js).
export const gamesFilter = createOverlay({
    elementId: 'gamesFilterOverlay',
    // The popup must not take the opening Triangle as an immediate close while it is still held.
    enterStates: { triangle: true },
    // The underlying Games panel's button watching did not run while the popup was open — the physical state of the closing button
    // (Circle/PS/Triangle) must be synced to the panel.
    syncOnClose: () => ({ states: gamesPanel.states, keys: ['cross', 'cancel', 'triangle'] }),
    onOpen: () => {
        gamesFilterRows = [];
        gamesFilterFocusIndex = 0;
        $('gamesFilterTitle').textContent = tr('games.filterTitle');
        $('gamesFilterHint').innerHTML =
            `<span>▲▼ ${esc(tr('hint.nav'))}</span>`
            + `<span>◀▶ ${esc(tr('settings.hintChange'))}</span>`
            + `<span>${btnIcon('confirm')} ${esc(tr('hint.select'))}</span>`
            + `<span>${btnIcon('back')} / ${btnIcon('menu')} ${esc(tr('hint.close'))}</span>`;
        refreshGamesFilterPopup();
    },
    onClose: () => renderGamesPanel(),
});

export function openGamesFilter() { gamesFilter.open(); }

export function closeGamesFilter(gp) { gamesFilter.close(gp); }

/** A new facet filter: the panel's list restarts at the top (its rows changed), the popup recounts. */
export function setGamesFacetFilter(next) {
    storeGamesFacetFilter(isFacetFilterActive(next) ? Object.freeze({ ...next }) : FACET_FILTER_NONE);
    setGamesPanelFocusIndex(0);
    setGamesPanelPendingFocusKey(null);
    refreshGamesFilterPopup();
}

/** ◀▶ (`wrap` false: stops at the ends) / ✕ (`wrap` true) on a row. */
function stepGamesFilterRow(row, d, wrap) {
    if (!row) return;
    if (row.kind === 'facet') {
        const options = facetOptions(row.dim, gamesFilterCounts, currentFacetFilter());
        const i = Math.max(0, options.indexOf(gamesFacetFilter[row.dim]));
        const n = options.length;
        const next = options[wrap ? (((i + d) % n) + n) % n : Math.max(0, Math.min(n - 1, i + d))];
        if (next !== gamesFacetFilter[row.dim]) setGamesFacetFilter({ ...gamesFacetFilter, [row.dim]: next });
        return;
    }
    if (row.kind === 'unplayed') { setGamesFacetFilter({ ...gamesFacetFilter, unplayed: !gamesFacetFilter.unplayed }); return; }
    if (row.kind === 'clear') { if (wrap) setGamesFacetFilter(FACET_FILTER_NONE); return; }
    if (row.kind === 'showHidden') {
        gamesShowHidden = !gamesShowHidden;
        refreshGamesFilterPopup();
        return;
    }
    if (gamesHiddenSources.has(row.id)) gamesHiddenSources.delete(row.id);
    else gamesHiddenSources.add(row.id);
    window.launcher.setPref('gamesHiddenSources', [...gamesHiddenSources]);
    refreshGamesFilterPopup();
}

function gamesFilterCountTag(n) {
    return safeHtml`<span class="games-facet-count">${n}</span>`;
}

function gamesFilterRowHtml(row, focused) {
    const cls = `settings-item settings-row${focused ? ' focused' : ''}`;
    const line = (label, end) => `<div class="${cls}"><span class="settings-row-main">`
        + safeHtml`<span class="settings-row-label">${label}</span>` + `${end}</span></div>`;
    const counts = gamesFilterCounts;
    if (row.kind === 'facet') {
        const value = gamesFacetFilter[row.dim];
        const n = !value ? counts.total : (row.dim === 'platform' ? counts.platform : row.dim === 'genre' ? counts.genre : counts.players).get(value) || 0;
        const text = facetValueLabel(row.dim, value, tr);
        return line(tr(`games.facet.${row.dim}`), safeHtml`<span class="settings-row-value">${text}</span>` + gamesFilterCountTag(n)
            + '<span class="settings-row-mark">◀ ▶</span>');
    }
    if (row.kind === 'unplayed') return line(tr('games.facetUnplayed'), gamesFilterCountTag(counts.unplayed) + settingsSwitch(!!gamesFacetFilter.unplayed));
    if (row.kind === 'clear') return line(tr('games.facetClear'), '');
    if (row.kind === 'showHidden') return line(tr('games.showHidden', { n: gamesHiddenGames.size }), settingsSwitch(gamesShowHidden));
    return line(filterChipLabel(row.id), settingsSwitch(!gamesHiddenSources.has(row.id)));
}

const GAMES_FILTER_SUBHEADS = { facet: 'games.facetHead', source: 'games.sourcesHead', showHidden: 'games.hiddenGames' };

function renderGamesFilter() {
    let prevKind = '';
    $('gamesFilterContent').innerHTML = gamesFilterRows.map((row, i) => {
        const group = row.kind === 'unplayed' || row.kind === 'clear' ? 'facet' : row.kind;
        const head = group !== prevKind && GAMES_FILTER_SUBHEADS[group]
            ? safeHtml`<div class="settings-subhead">${tr(GAMES_FILTER_SUBHEADS[group])}</div>` : '';
        prevKind = group;
        return head + gamesFilterRowHtml(row, i === gamesFilterFocusIndex);
    }).join('');
    const el = document.querySelector('#gamesFilterContent .focused');
    if (el) el.scrollIntoView({ block: 'nearest' });
}

export function handleGamesFilterInput(gp) {
    const count = gamesFilterRows.length;
    const bs = gamesFilter.states;
    navList(gp, bs, {
        count,
        move: (d, repeated) => { gamesFilterFocusIndex = stepIndex(gamesFilterFocusIndex, d, count, repeated); renderGamesFilter(); },
        onSelect: () => stepGamesFilterRow(gamesFilterRows[gamesFilterFocusIndex], 1, true),
        onBack: () => closeGamesFilter(gp),
    });
    const side = (d) => { stepGamesFilterRow(gamesFilterRows[gamesFilterFocusIndex], d, false); feedback('nav'); };
    edgeRepeat(bs, 'left', gp.buttons[BTN.left]?.pressed, () => side(-1));
    edgeRepeat(bs, 'right', gp.buttons[BTN.right]?.pressed, () => side(1));
    edge(bs, 'triangle', gp.buttons[BTN.triangle]?.pressed, () => closeGamesFilter(gp));
}
