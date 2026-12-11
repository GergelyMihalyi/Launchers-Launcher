// Games panel — a STANDALONE overlay (NOT a Settings subview): the "All games" list, opened from the sidebar's game strips ("All games"
// tile / △) and a launcher popup's "Its games" row. This file is the core: the panel's state, its lifecycle (open/close/refresh), the
// location memory and the RetroArch drill-down. The other responsibilities live in the sibling files: input (the gamepad dispatch
// `handleGamesPanelInput`) · launch (the shared `startGameLaunch()`) · sources (source tables) · covers (lazy covers) · search (live search) ·
// render (`renderGamesPanel()`) · cells (the sections' HTML) · unified (ALL list + virtualization) · favorites · facets (the △ filter's
// state + matching) · filter (the △ filter popup) · details (game details) · data (loading/refresh).
// **A two-level view ONLY for RetroArch** (root "system" row → the system's FULL ROM list as a cover grid, L2/R2 letter jump;
// `openRetroSystem`/`backFromRetroSystem`) — the ~15,700 item set would be unnavigable in one piece. There is NO drill-down for the
// emulators: the root view lists the games directly (`{ type: '<x>-game' }` rows, `EMULATOR_SOURCES`-driven, a cover grid by default,
// switchable to a list with `gamesViewMode`). Background: docs/dev/games-panel.md#the-panel-ui

import { btnGlyph } from '../controller/controller-labels.js';
import { createOverlay } from '../controller/overlay-lifecycle.js';
import { showTipOnce } from '../home/tips.js';
import { tr } from '../i18n/i18n.js';
import { HOME_EDGE_KEYS, buttonStates } from '../state.js';
import { $, emptyState, ignoreError, loadingBlock } from '../util.js';
import { resetNetworkCoverFetchState, resetRetroCoverFetchState, setUnifiedRetroCoverRequested } from './games-panel-covers.js';
import { refreshGamesPanel } from './games-panel-data.js';
import { gamesFilter } from './games-panel-filter.js';
import { renderGamesPanel, renderGamesPanelHint } from './games-panel-render.js';
import { gamesPanelQuery, setGamesPanelQuery, setGamesSearchDock, setGamesSearchTyping, systemGamesView } from './games-panel-search.js';
import { favoriteKeyOfRow } from './games-panel-sources.js';

// root list: [{ type: 'game', name, source, cover } | { type: 'retro-system', system, count }
//   | { type: 'ryujinx-game'|'pcsx2-game'|'duckstation-game', id, name, path, ..., cover }]
export let gamesPanelRows = [];
/** @param {typeof gamesPanelRows} v */
export function setGamesPanelRows(v) { gamesPanelRows = v; }

export let gamesPanelVisibleRows = []; // the rows actually visible in the root view (source-filtered) - the focus moves on these
/** @param {typeof gamesPanelVisibleRows} v */
export function setGamesPanelVisibleRows(v) { gamesPanelVisibleRows = v; }

export let gamesPanelSource = 'all'; // the active source filter — 'all' | 'fav' | a game collection id | steam/gog/legendary/nile | 'retro' | …
/** @param {typeof gamesPanelSource} v */
export function setGamesPanelSource(v) { gamesPanelSource = v; }

export let gamesPanelFavorites = []; // pinned favorite games (get-favorite-games IPC)
/** @param {typeof gamesPanelFavorites} v */
export function setGamesPanelFavorites(v) { gamesPanelFavorites = v; }

export let gamesPanelFocusIndex = 0;
/** @param {typeof gamesPanelFocusIndex} v */
export function setGamesPanelFocusIndex(v) { gamesPanelFocusIndex = v; }

export let gamesPanelLoadOk = true;
/** @param {typeof gamesPanelLoadOk} v */
export function setGamesPanelLoadOk(v) { gamesPanelLoadOk = v; }

export let gamesPanelGridCols = 1; // the cover grid's column count (measured after rendering)
/** @param {typeof gamesPanelGridCols} v */
export function setGamesPanelGridCols(v) { gamesPanelGridCols = v; }

// Grid/list display per source (`gamesViewMode` config key, Settings → Games → "Grid or list" subview). Only stores the DEVIATIONS —
// `effectiveViewMode()` gives the actual mode. main does not push it live (no push listener) — Settings and the Games panel are two
// separate, mutually exclusive overlays, and `refreshGamesPanel()` requests fresh data at the next open/refresh of the panel anyway, like
// for `gamesHiddenSources`.

export let gamesViewModeMap = {};
/** @param {typeof gamesViewModeMap} v */
export function setGamesViewModeMap(v) { gamesViewModeMap = v; }

// Sort order per source (`gamesSortMode`; toggled with R3) + the per-game sort data (`get-games-sort-stats`: { <favorite-key>: { at,
// totalMs } }). Loaded when the panel opens/refreshes.
export let gamesSortModeMap = {};
/** @param {typeof gamesSortModeMap} v */
export function setGamesSortModeMap(v) { gamesSortModeMap = v; }
export let gamesSortStats = {};
/** @param {typeof gamesSortStats} v */
export function setGamesSortStats(v) { gamesSortStats = v; }

// "ALL" + RetroArch (see the block above `NAME_COLLATOR`): the full ROM set as `'unified'` rows; `null` = the background load has not happened
// yet (or failed) — the ALL view then shows the old per-system summary. The row objects are PERSISTENT (the cover download writes `cover` in
// place); `Sig` is the system:count signature of the last load (with an unchanged set a reload drops the fresh data so the patched covers
// stay).

export let gamesPanelRetroUnified = null;
/** @param {typeof gamesPanelRetroUnified} v */
export function setGamesPanelRetroUnified(v) { gamesPanelRetroUnified = v; }

export let gamesPanelRetroSig = '';
/** @param {typeof gamesPanelRetroSig} v */
export function setGamesPanelRetroSig(v) { gamesPanelRetroSig = v; }

// The flatpak emulator ROM folders the sandbox does NOT see (`get-rom-access`): [{ source, name, dir }] — a warning row at the top of the
// list (the launcher lists it, the emulator cannot find it).
export let gamesPanelRomAccess = [];
/** @param {typeof gamesPanelRomAccess} v */
export function setGamesPanelRomAccess(v) { gamesPanelRomAccess = v; }

// After entering a system: a sub-state independent of the root, ONLY for RetroArch (Ryujinx/PCSX2 are not drill-downs but direct root-list
// rows). `null` = the root view is active.

export let gamesPanelSystem = null;

export let gamesPanelSystemGames = []; // [{ label, path, cover }]
/** @param {typeof gamesPanelSystemGames} v */
export function setGamesPanelSystemGames(v) { gamesPanelSystemGames = v; }

let gamesPanelRootFocusIndex = 0; // the root's focus while a system view is active

// --- Panel lifecycle ---

// `initialSource` (optional) — the "Open games" quick-menu row of a launcher card (openGamesPanelForLauncher) opens with a preselected source
// filter this way; the normal "All games" / △ entry calls it without a parameter, the 'all' default stays. Lifecycle on the shared
// `createOverlay` (renderer/controller/overlay-lifecycle.js). The root view and the RetroArch system view use the SAME `gamesPanel.states` (not swapped on a view
// change).
export const gamesPanel = createOverlay({
    elementId: 'gamesOverlay',
    // The panel must not take the opening button as its own press: the Cross (from the "All games" tile) would be an
    // immediate selection, the △ (the home screen's games shortcut) would open the source filter right away.
    enterStates: { cross: true, triangle: true },
    // The main navigation's buttonStates were not updated while the panel was open — otherwise the main branch would see the closing
    // (Circle/PS) and the opening (Cross) button as new presses (an immediate back / activating the focused tile).
    syncOnClose: () => ({ states: buttonStates, keys: HOME_EDGE_KEYS }),
    onOpen: (initialSource) => {
        // Location memory: an open without parameters (△ / "All games" / back from a game) continues where the panel was closed; the card menu's
        // "Open games" (a specific source) starts from the top.
        const mem = initialSource ? null : gamesPanelMemory;
        gamesPanelSystem = null;
        gamesPanelVisibleRows = []; // input during the load must not act on the PREVIOUS open's rows (✕ launched a game not on screen)
        gamesFilter.reset();
        gamesPanelFocusIndex = mem ? mem.focusIndex : 0;
        gamesPanelPendingFocusKey = mem ? mem.focusKey : null;
        gamesPanelSource = initialSource || (mem && mem.source) || 'all';
        showTipOnce('gamesPanel');
        setGamesPanelQuery(mem ? mem.query : '');
        setGamesSearchTyping(false);
        setGamesSearchDock(false);
        setUnifiedRetroCoverRequested(new Set());
        resetNetworkCoverFetchState();
        $('gamesPanelContent').innerHTML = loadingBlock();
        renderGamesPanelHint();
        refreshGamesPanel().then(() => {
            // It was closed inside a RetroArch system's ROM list → step back there, onto the ROM. The system is looked up among the
            // root rows: under a △ filter / search the RETRO chip shows a flat ROM list without the system rows.
            if (!mem || !mem.system || !gamesPanel.isOpen() || gamesPanelSystem) return;
            if (!gamesPanelRows.some((r) => r.type === 'retro-system' && r.system === mem.system)) return;
            const i = gamesPanelVisibleRows.findIndex((r) => r.type === 'retro-system' && r.system === mem.system);
            if (i >= 0) gamesPanelFocusIndex = i;
            gamesPanelPendingFocusKey = null;
            openRetroSystem(mem.system, mem.systemFocusKey).catch(ignoreError);
        }).catch(ignoreError);
    },
    onClose: () => { gamesPanelMemory = captureGamesPanelMemory(); },
});

// --- Location memory (user decision: only for the current run, no config key) ---
// On close (○ OR launching a game from the panel) we save where the focus was; the next open without parameters returns here. The focus is
// restored by KEY (not by index): the list may refresh meanwhile, and the full RetroArch set loads in the background —
// `gamesPanelPendingFocusKey` lives until the item appears or the user moves away.
let gamesPanelMemory = null;
/** @param {typeof gamesPanelMemory} v */
export function setGamesPanelMemory(v) { gamesPanelMemory = v; }
let gamesPanelPendingFocusKey = null;

// --- Focus transitions: a focus the USER moves drops the key waiting to be restored (else the location memory would pull the focus back
// when the item appears). The plain `setGamesPanelFocusIndex` is only for keeping the index inside a changed list. ---
/** The user moved the focus to row `i`. @param {number} i */
export function focusGamesRow(i) {
    gamesPanelPendingFocusKey = null;
    gamesPanelFocusIndex = i;
}
/** The list changed under the user (sort, filter, search): its top. */
export function moveGamesFocusToTop() { focusGamesRow(0); }
/** The user picked another source filter: its list from the top. @param {string} id */
export function switchGamesSource(id) {
    gamesPanelSource = id;
    moveGamesFocusToTop();
}

// The stable id of a root-view row (like the favorite keys, see `focusedGameEntry` in games-panel-favorites.js).
export function gamesRowKey(row) {
    if (!row) return null;
    if (row.type === 'retro-system') return `sys:${row.system}`;
    return favoriteKeyOfRow(row);
}

function captureGamesPanelMemory() {
    if (gamesPanelSystem) {
        const g = systemGamesView()[gamesPanelFocusIndex];
        return {
            source: gamesPanelSource, query: '', focusIndex: gamesPanelRootFocusIndex,
            focusKey: `sys:${gamesPanelSystem}`,
            system: gamesPanelSystem, systemFocusKey: g ? g.path : null,
        };
    }
    return {
        source: gamesPanelSource, query: gamesPanelQuery, focusIndex: gamesPanelFocusIndex,
        focusKey: gamesRowKey(gamesPanelVisibleRows[gamesPanelFocusIndex]),
        system: null, systemFocusKey: null,
    };
}

// Called by renderGamesPanel() after computing the visible rows: if the item to restore is already in the list, sets the focus on it.
export function applyPendingGamesFocus() {
    if (!gamesPanelPendingFocusKey) return;
    const i = gamesPanelVisibleRows.findIndex((r) => gamesRowKey(r) === gamesPanelPendingFocusKey);
    if (i < 0) return;
    gamesPanelFocusIndex = i;
    gamesPanelPendingFocusKey = null;
}

// `initialSource` (optional) — see above.
export function openGamesPanel(initialSource) { gamesPanel.open(initialSource); }

export function closeGamesPanel(gp) { gamesPanel.close(gp); }

// Opens the full ROM list of a system (X on a root "retro-system" row). For big systems (e.g. NES ~5000 items) in the cover grid ▲▼◀▶ =
// plain grid navigation, L2/R2 = letter jump. `focusPath` (optional) — location memory: focus this ROM after the list loads.
export async function openRetroSystem(system, focusPath) {
    gamesPanelRootFocusIndex = gamesPanelFocusIndex;
    gamesPanelSystem = system;
    // the previous system's list must not be shown / launched (with THIS system's core) while the new one loads
    gamesPanelSystemGames = [];
    gamesPanelFocusIndex = 0;
    gamesPanelPendingFocusKey = null;
    setGamesPanelQuery(''); // the drill-down is a separate search scope
    resetRetroCoverFetchState();
    $('gamesPanelContent').innerHTML = loadingBlock();
    renderGamesPanelHint();

    const res = await window.launcher.listRetroarchGames(system);
    if (!gamesPanel.isOpen() || gamesPanelSystem !== system) return; // closed/left meanwhile

    if (!res.ok) {
        $('gamesPanelContent').innerHTML =
            emptyState(tr('games.retroListFailed'), `${btnGlyph('back')} ${tr('hint.back').toUpperCase()}`);
        return;
    }
    gamesPanelSystemGames = res.items || [];
    // (a collapsed title is found by any of its versions — the details view may have switched to one) — in the SHOWN list, the one the
    // focus indexes (hidden ROMs / a filter drop rows from it)
    if (focusPath) {
        gamesPanelFocusIndex = Math.max(0, systemGamesView().findIndex((g) => g.path === focusPath
            || (Array.isArray(g.variants) && g.variants.some((v) => v.path === focusPath))));
    }
    renderGamesPanel();
}

export function backFromRetroSystem() {
    gamesPanelSystem = null;
    gamesPanelSystemGames = [];
    setGamesPanelQuery('');
    gamesPanelFocusIndex = gamesPanelRootFocusIndex;
    resetRetroCoverFetchState();
    renderGamesPanelHint();
    renderGamesPanel();
}
