// Games panel — a STANDALONE overlay (NOT a Settings subview): the "All games" list, opened from the sidebar's game strips ("All games"
// tile / △) and a launcher popup's "Its games" row. This file is the "controller": panel lifecycle (open/close/refresh), pinning, the shared
// `startGameLaunch()` launch entry and the gamepad input dispatch (`handleGamesPanelInput`). The other responsibilities live in the sibling
// files (all loaded AFTER state.js, BEFORE card-menu.js): sources (source tables) · covers (lazy covers) · search (live search) · render
// (HTML builders + `renderGamesPanel()`) · unified (ALL list + virtualization) · favorites · facets (the △ filter's state + matching) ·
// filter (the △ filter popup) · details (game details) · data (loading/refresh).
// **A two-level view ONLY for RetroArch** (root "system" row → the system's FULL ROM list as a cover grid, L2/R2 letter jump;
// `openRetroSystem`/`backFromRetroSystem`) — the ~15,700 item set would be unnavigable in one piece. There is NO drill-down for the
// emulators: the root view lists the games directly (`{ type: '<x>-game' }` rows, `EMULATOR_SOURCES`-driven, a cover grid by default,
// switchable to a list with `gamesViewMode`). Background: docs/dev/games-panel.md#the-panel-ui

import { BTN, edge, edgeHold, edgeRepeat } from '../controller/controller-edge.js';
import { btnGlyph } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { armLaunchWatchdog } from '../gamepad.js';
import { showTipOnce } from '../home/tips.js';
import { tr } from '../i18n/i18n.js';
import { showLoading } from '../overlays.js';
import { HOME_EDGE_KEYS, buttonStates, homeView, isLaunching, setIsLaunching } from '../state.js';
import { showStatus } from '../toast.js';
import { $, createOverlay, emptyState, ignoreError, skeletonList } from '../util.js';
import { availableSources, isPinnedSource } from './games-panel-chips.js';
import { resetNetworkCoverFetchState, resetRetroCoverFetchState, setUnifiedRetroCoverRequested } from './games-panel-covers.js';
import { refreshGamesLibrary, refreshGamesPanel } from './games-panel-data.js';
import { openGameDetailsForFocused } from './games-panel-details.js';
import { toggleFavoriteFocused } from './games-panel-favorites.js';
import { gamesFilter, openGamesFilter } from './games-panel-filter.js';
import { effectiveViewMode, gridNavIndex, nextInCycle, nextLetterIndex } from './games-panel-nav.js';
import { isGridRow, renderGamesPanel, renderGamesPanelHint } from './games-panel-render.js';
import { takeLauncherRestart } from './games-panel-restart.js';
import { gamesPanelQuery, openGamesSearch, setGamesPanelQuery, setGamesQuery, setGamesSearchDock, setGamesSearchTyping, systemGamesView } from './games-panel-search.js';
import { EMULATOR_SOURCE_BY_ID, EMULATOR_SOURCE_BY_TYPE, GAME_SOURCE_BY_ID, gameRowKey } from './games-panel-sources.js';
import { effectiveSortMode, nextSortMode } from './games-panel-unified.js';

export let gamesPanelRows = []; // root list: [{ type: 'game', name, source, cover } | { type: 'retro-system', system, count } | { type: 'ryujinx-game'|'pcsx2-game'|'duckstation-game', id, name, path, ..., cover }]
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
// `createOverlay` (renderer/util.js). The root view and the RetroArch system view use the SAME `gamesPanel.states` (not swapped on a view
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
        $('gamesPanelContent').innerHTML = skeletonList();
        renderGamesPanelHint();
        refreshGamesPanel().then(() => {
            // It was closed inside a RetroArch system's ROM list → step back there, onto the ROM.
            if (!mem || !mem.system || !gamesPanel.isOpen() || gamesPanelSystem) return;
            const i = gamesPanelVisibleRows.findIndex((r) => r.type === 'retro-system' && r.system === mem.system);
            if (i < 0) return;
            gamesPanelFocusIndex = i;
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
/** @param {typeof gamesPanelPendingFocusKey} v */
export function setGamesPanelPendingFocusKey(v) { gamesPanelPendingFocusKey = v; }

// The stable id of a root-view row (like the favorite keys, see `focusedGameEntry` in games-panel-favorites.js).
export function gamesRowKey(row) {
    if (!row) return null;
    if (row.type === 'retro-system') return `sys:${row.system}`;
    if (row.type === 'unified') return row.favKey || null;
    if (row.type === 'favorite') return row.key || null;
    if (row.type === 'game') return gameRowKey(row) || null;
    const src = EMULATOR_SOURCE_BY_TYPE[row.type];
    return src ? `${src.keyPrefix}-${row[src.idField]}` : null;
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

function cycleSource(dir) {
    const list = availableSources();
    if (list.length < 2) return;
    gamesPanelSource = nextInCycle(list, gamesPanelSource, dir);
    gamesPanelFocusIndex = 0;
    gamesPanelPendingFocusKey = null;
    renderGamesPanelHint();
    // The lazy cover download of the network-downloading launchers (Ryujinx/PCSX2/Dolphin/DuckStation) is scheduled from the tail of
    // `renderGamesPanel()` (the RetroArch pattern) — no separate call here.
    renderGamesPanel();
    feedback('nav');
}

// R3: switches the source's sort order (name → last played → playtime). Favorites, the collections (hand-ordered lists) and RetroArch (no
// per-ROM data) cannot be sorted; the mode is kept per source (`gamesSortMode`).
function cycleSortMode() {
    const id = gamesPanelSource;
    if (isPinnedSource(id) || id === 'retro') { feedback('back'); return; }
    const next = nextSortMode(effectiveSortMode(gamesSortModeMap, id));
    gamesSortModeMap = { ...gamesSortModeMap, [id]: next };
    window.launcher.setPref('gamesSortMode', { id, mode: next });
    gamesPanelFocusIndex = 0;
    gamesPanelPendingFocusKey = null;
    renderGamesPanel();
    feedback('nav');
    showStatus(tr('games.sortMode', { mode: tr(`games.sort.${next}`) }));
}

// Opens the full ROM list of a system (X on a root "retro-system" row). For big systems (e.g. NES ~5000 items) in the cover grid ▲▼◀▶ =
// plain grid navigation, L2/R2 = letter jump. `focusPath` (optional) — location memory: focus this ROM after the list loads.
export async function openRetroSystem(system, focusPath) {
    gamesPanelRootFocusIndex = gamesPanelFocusIndex;
    gamesPanelSystem = system;
    gamesPanelFocusIndex = 0;
    gamesPanelPendingFocusKey = null;
    setGamesPanelQuery(''); // the drill-down is a separate search scope
    resetRetroCoverFetchState();
    $('gamesPanelContent').innerHTML = skeletonList();
    renderGamesPanelHint();

    const res = await window.launcher.listRetroarchGames(system);
    if (!gamesPanel.isOpen() || gamesPanelSystem !== system) return; // closed/left meanwhile

    if (!res.ok) {
        $('gamesPanelContent').innerHTML =
            emptyState(tr('games.retroListFailed'), `${btnGlyph('back')} ${tr('hint.back').toUpperCase()}`);
        return;
    }
    gamesPanelSystemGames = res.items || [];
    // (a collapsed title is found by any of its versions — the details view may have switched to one)
    if (focusPath) {
        gamesPanelFocusIndex = Math.max(0, gamesPanelSystemGames.findIndex((g) => g.path === focusPath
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

// SHARED entry of a game-level launch: the root and system views AND the sidebar's game strips (`launchRecentGame`) call it — the `kind → launch
// IPC` mapping in one place. Every IPC goes through main's normal `spawnGame()`, hence the same `isLaunching` + `showLoading` +
// `armLaunchWatchdog`.
//   kind      — 'steam' | 'heroic' | 'retroarch' | 'lutris' | the id of a registry emulator (launcher-registry.js)
//   params    — the launch IPC parameters (steam: {appid}; heroic: {appName, runner}; retroarch: {system, path}; lutris: {id}; emulator: the registry's `launchParams`)
//   name/cover — the loading overlay's title + cover (also booked as the "recently played" cover)
//   fromPanel — the Games overlay must be closed first

/**
 * @param {{ kind: string, params?: Object, name?: string, cover?: string|null, fromPanel?: boolean }} opts
 */
export function startGameLaunch({ kind, params, name, cover, fromPanel }) {
    if (isLaunching) return;
    const p = params || {};
    const send = {
        steam: () => window.launcher.launchSteamGame({ appid: p.appid, name, cover: cover || null }),
        heroic: () => window.launcher.launchHeroicGame({
            appName: p.appName, runner: p.runner, name, cover: cover || null, closeRunning: takeLauncherRestart('heroic', p.appName),
        }),
        retroarch: () => window.launcher.launchRetroarchGame({ system: p.system, path: p.path, name }),
        lutris: () => window.launcher.launchLutrisGame({ id: p.id, name }),
        // Custom ROM-folder source — over the `launch-custom-game` IPC.
        custom: () => window.launcher.launchCustomGame({ launcherId: p.launcherId, path: p.path, name }),
    }[kind] || (EMULATOR_SOURCE_BY_ID[kind]
        // The registry emulators over the SHARED `launch-emulator-game` IPC — `params` come from the registry's `launchParams`
        // (`launch(row)` of games-panel-sources.js); `name`/`cover` are needed for the "recently played" booked at launch time.
        // A `freshEnv` source's launch held for a running program: the same game again confirms its restart (games-panel-restart.js).
        ? () => window.launcher.launchEmulatorGame({
            ...p, source: kind, name, cover: cover || null,
            closeRunning: !!EMULATOR_SOURCE_BY_ID[kind].freshEnv && takeLauncherRestart(kind, String(p[EMULATOR_SOURCE_BY_ID[kind].idField] || '')),
        })
        : null);
    if (!send) return;
    if (fromPanel) closeGamesPanel();
    feedback('launch');
    setIsLaunching(true);
    homeView.onLaunchStart();
    showLoading(name, tr('verb.launching'), kind, cover);
    send();
    armLaunchWatchdog();
}

// --- Input ---

// `repeated` = repeat of a held direction (edgeRepeat) — sound only then, no rumble.
function focusRow(ni, repeated) {
    gamesPanelPendingFocusKey = null; // the user navigated away — the location memory no longer overrides it
    if (ni !== gamesPanelFocusIndex) {
        gamesPanelFocusIndex = ni;
        renderGamesPanel();
        feedback('nav', { repeated });
    }
}

function selectRootRow() {
    const row = gamesPanelVisibleRows[gamesPanelFocusIndex];
    if (!row) return;
    if (row.type === 'retro-system') {
        feedback('nav');
        openRetroSystem(row.system);
        return;
    }
    if (row.type === 'unified') {
        startGameLaunch({ ...row.launch, name: row.name, cover: row.cover, fromPanel: true });
        return;
    }
    if (row.type === 'favorite') {
        startGameLaunch({ kind: row.kind, params: row.params, name: row.name, cover: row.cover, fromPanel: true });
        return;
    }
    const emu = EMULATOR_SOURCE_BY_TYPE[row.type]; // ryujinx-game / pcsx2-game / cemu-game / …
    if (emu) {
        startGameLaunch({ ...emu.launch(row), name: row.name, cover: row.cover, fromPanel: true });
        return;
    }
    const src = GAME_SOURCE_BY_ID[row.source]; // steam / gog / legendary / nile
    if (src) startGameLaunch({ ...src.launch(row), name: row.name, cover: row.cover, fromPanel: true });
}

// The letter jump (L2/R2, RetroArch system ROM view) repeats slower than stepping when held.

const LETTER_REPEAT_INTERVAL_MS = 150;

// The four step directions (the left stick is already folded into the D-pad — controller-read.js `foldLeftStick`).
function gamesPanelDirections(gp) {
    return {
        up: !!gp.buttons[BTN.up]?.pressed,
        down: !!gp.buttons[BTN.down]?.pressed,
        left: !!gp.buttons[BTN.left]?.pressed,
        right: !!gp.buttons[BTN.right]?.pressed,
    };
}

export function handleGamesPanelInput(gp) {
    if (gamesPanelSystem) {
        // In grid mode plain grid navigation, like the root grid (`gridNavIndex`, headRows: 0, every entry is a grid cell). This replaced the old
        // D-pad "page by 12". In list mode ◀▶ is a no-op, ▲▼ a simple ±1 step. The L2/R2 letter jump is unchanged in BOTH modes (index-based).
        const view = systemGamesView();
        const count = view.length;
        const st = gamesPanel.states;
        const grid = effectiveViewMode(gamesViewModeMap, 'retro') === 'grid';
        const nav = (dir, rep) => {
            if (!grid) {
                if (dir === 'up') focusRow(Math.max(0, gamesPanelFocusIndex - 1), rep);
                else if (dir === 'down') focusRow(Math.min(count - 1, gamesPanelFocusIndex + 1), rep);
                return;
            }
            focusRow(gridNavIndex(gamesPanelFocusIndex, dir, gamesPanelGridCols, count, count, 0), rep);
        };
        // A held direction / letter jump repeats (edgeRepeat). The left stick steps like the D-pad.
        const dir = gamesPanelDirections(gp);
        edgeRepeat(st, 'up', dir.up, (rep) => nav('up', rep));
        edgeRepeat(st, 'down', dir.down, (rep) => nav('down', rep));
        edgeRepeat(st, 'left', dir.left, (rep) => nav('left', rep));
        edgeRepeat(st, 'right', dir.right, (rep) => nav('right', rep));
        edgeRepeat(st, 'letterPrev', gp.buttons[BTN.l2]?.pressed, (rep) => focusRow(nextLetterIndex(view.map((g) => g.label), gamesPanelFocusIndex, -1), rep), { interval: LETTER_REPEAT_INTERVAL_MS });
        edgeRepeat(st, 'letterNext', gp.buttons[BTN.r2]?.pressed, (rep) => focusRow(nextLetterIndex(view.map((g) => g.label), gamesPanelFocusIndex, 1), rep), { interval: LETTER_REPEAT_INTERVAL_MS });
        // short □ = details view (games-panel-details.js), held = favorite on/off; △ = the filter popup (no platform, no launchers here).
        edgeHold(st, 'square', gp.buttons[BTN.square]?.pressed, () => { openGameDetailsForFocused(); }, () => toggleFavoriteFocused());
        edge(st, 'triangle', gp.buttons[BTN.triangle]?.pressed, () => openGamesFilter());
        edge(st, 'search', gp.buttons[BTN.select]?.pressed, () => openGamesSearch()); // Select/View = search
        edge(st, 'cross', gp.buttons[BTN.cross]?.pressed, () => {
            const game = view[gamesPanelFocusIndex];
            if (!game) return;
            startGameLaunch({
                kind: 'retroarch', params: { system: gamesPanelSystem, path: game.path }, name: game.label,
                cover: game.cover, fromPanel: true,
            });
        });
        edge(st, 'cancel', gp.buttons[BTN.circle]?.pressed || gp.buttons[BTN.ps]?.pressed, () => {
            feedback('back');
            if (gamesPanelQuery) setGamesQuery(''); // with an active search the first back only clears it
            else backFromRetroSystem();
        });
        return;
    }

    // Root view: (source-filtered) cover grid + retro list rows. ▲▼ = row, ◀▶ = column, L2/R2 = switch the
    // source filter.
    const total = gamesPanelVisibleRows.length;
    const st = gamesPanel.states;
    // `nGames` (the number of grid cells) is only needed on an edge — on the ~16,000 row ALL + RetroArch list a per-frame (60 fps) `filter`
    // would be a needless load.
    const nav = (dir, rep) => {
        const nGames = gamesPanelVisibleRows.filter(isGridRow).length;
        focusRow(gridNavIndex(gamesPanelFocusIndex, dir, gamesPanelGridCols, nGames, total, 0), rep);
    };
    // ◀▶ = the usual grid navigation (for the retro-system list rows gridNavIndex is already a no-op on ◀▶).
    const onHorizontal = (dir, rep) => nav(dir > 0 ? 'right' : 'left', rep);
    const dir = gamesPanelDirections(gp);
    edgeRepeat(st, 'up', dir.up, (rep) => nav('up', rep));
    edgeRepeat(st, 'down', dir.down, (rep) => nav('down', rep));
    edgeRepeat(st, 'left', dir.left, (rep) => onHorizontal(-1, rep));
    edgeRepeat(st, 'right', dir.right, (rep) => onHorizontal(1, rep));
    edge(st, 'srcPrev', gp.buttons[BTN.l2]?.pressed, () => cycleSource(-1));
    edge(st, 'srcNext', gp.buttons[BTN.r2]?.pressed, () => cycleSource(1));
    // short □ = details view, held = favorite on/off — where there is nothing to show (a RetroArch system row) the tap is a no-op.
    edgeHold(st, 'square', gp.buttons[BTN.square]?.pressed, () => { openGameDetailsForFocused(); }, () => toggleFavoriteFocused());
    // △ → the filter popup (platform / genre / players / not played yet, the launchers of ALL, the hidden games).
    edge(st, 'triangle', gp.buttons[BTN.triangle]?.pressed, () => openGamesFilter());
    edge(st, 'search', gp.buttons[BTN.select]?.pressed, () => openGamesSearch()); // Select/View = search
    edge(st, 'sort', gp.buttons[BTN.r3]?.pressed, () => cycleSortMode()); // R3 = switch the sort order
    edge(st, 'refresh', gp.buttons[BTN.start]?.pressed, () => refreshGamesLibrary()); // Start/Options = refresh
    edge(st, 'cross', gp.buttons[BTN.cross]?.pressed, () => selectRootRow()); // ✕ = open (RetroArch system) / launch
    edge(st, 'cancel', gp.buttons[BTN.circle]?.pressed || gp.buttons[BTN.ps]?.pressed, () => {
        feedback('back');
        if (gamesPanelQuery) setGamesQuery(''); // with an active search the first back only clears it
        else closeGamesPanel(gp);
    });
}
