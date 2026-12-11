// Games panel — the gamepad input dispatch (`handleGamesPanelInput`): the root view's grid / list navigation, source switch (L2/R2),
// sort switch (R3), refresh and select / launch, and the RetroArch system view's navigation + letter jump. The panel's state and
// lifecycle: games-panel.js. Background: docs/dev/games-panel.md#the-panel-ui

import { BTN, edge, edgeHold, edgeRepeat, edgePressed } from '../controller/controller-edge.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';
import { isGridRow } from './games-panel-cells.js';
import { availableSources, isPinnedSource } from './games-panel-chips.js';
import { refreshGamesLibrary } from './games-panel-data.js';
import { openGameDetailsForFocused } from './games-panel-details.js';
import { toggleFavoriteFocused } from './games-panel-favorites.js';
import { openGamesFilter } from './games-panel-filter.js';
import { startGameLaunch } from './games-panel-launch.js';
import { effectiveViewMode, gridNavIndex, nextInCycle, nextLetterIndex } from './games-panel-nav.js';
import { renderGamesPanel, renderGamesPanelHint } from './games-panel-render.js';
import { gamesPanelQuery, openGamesSearch, setGamesQuery, systemGamesView } from './games-panel-search.js';
import { EMULATOR_SOURCE_BY_TYPE, GAME_SOURCE_BY_ID } from './games-panel-sources.js';
import { effectiveSortMode, nextSortMode } from './games-panel-unified.js';
import {
    backFromRetroSystem, closeGamesPanel, focusGamesRow, gamesPanel, gamesPanelFocusIndex, gamesPanelGridCols, gamesPanelSource,
    gamesPanelSystem, gamesPanelVisibleRows, gamesSortModeMap, gamesViewModeMap, moveGamesFocusToTop, openRetroSystem, setGamesSortModeMap,
    switchGamesSource,
} from './games-panel.js';

function cycleSource(dir) {
    const list = availableSources();
    if (list.length < 2) return;
    switchGamesSource(nextInCycle(list, gamesPanelSource, dir));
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
    setGamesSortModeMap({ ...gamesSortModeMap, [id]: next });
    window.launcher.setPref('gamesSortMode', { id, mode: next });
    moveGamesFocusToTop();
    renderGamesPanel();
    feedback('nav');
    showStatus(tr('games.sortMode', { mode: tr(`games.sort.${next}`) }));
}

// `repeated` = repeat of a held direction (edgeRepeat) — sound only then, no rumble.
function focusRow(ni, repeated) {
    const moved = ni !== gamesPanelFocusIndex;
    focusGamesRow(ni); // the user navigated — the location memory no longer overrides it
    if (moved) {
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

// The buttons both views share, after the view's own: the four directions (`nav`, repeating while held — the left stick is already folded
// into the D-pad, controller-read.js `foldLeftStick`), short □ = details (games-panel-details.js) / held □ = favorite on/off (a no-op
// where there is nothing to show — a RetroArch system row), △ = the filter popup, Select/View = search, ✕ = `onSelect`, ○ = back: with
// an active search the first back only clears it, then `onBack`. ○ last: nothing runs after the panel closed.
function bindCommonButtons(gp, st, { nav, onSelect, onBack }) {
    for (const dir of ['up', 'down', 'left', 'right']) edgeRepeat(st, dir, !!gp.buttons[BTN[dir]]?.pressed, (rep) => nav(dir, rep));
    edgeHold(st, 'square', gp.buttons[BTN.square]?.pressed, {
        onTap: () => { openGameDetailsForFocused(); }, onHold: () => toggleFavoriteFocused(),
    });
    edge(st, 'triangle', gp.buttons[BTN.triangle]?.pressed, () => openGamesFilter());
    edge(st, 'search', gp.buttons[BTN.select]?.pressed, () => openGamesSearch());
    edge(st, 'cross', gp.buttons[BTN.cross]?.pressed, onSelect);
    edge(st, 'cancel', edgePressed(gp, 'cancel'), () => {
        feedback('back');
        if (gamesPanelQuery) setGamesQuery('');
        else onBack();
    });
}

// A RetroArch system's ROM list. Grid mode: plain grid navigation like the root grid (`gridNavIndex`, every entry a cell); list mode:
// ▲▼ ±1, ◀▶ no-op. L2/R2 = the letter jump (index-based, both modes; repeats slower than a step when held).
function handleSystemViewInput(gp) {
    const view = systemGamesView();
    const count = view.length;
    const st = gamesPanel.states;
    const grid = effectiveViewMode(gamesViewModeMap, 'retro') === 'grid';
    const nav = (dir, rep) => {
        if (!count) return; // loading / nothing matches — no row to move to (focus -1 drew the "empty" state over the loader)
        if (!grid) {
            if (dir === 'up') focusRow(Math.max(0, gamesPanelFocusIndex - 1), rep);
            else if (dir === 'down') focusRow(Math.min(count - 1, gamesPanelFocusIndex + 1), rep);
            return;
        }
        focusRow(gridNavIndex(gamesPanelFocusIndex, dir, { cols: gamesPanelGridCols, nGames: count, total: count }), rep);
    };
    const letterJump = (step) => (rep) => { if (count) focusRow(nextLetterIndex(view.map((g) => g.label), gamesPanelFocusIndex, step), rep); };
    edgeRepeat(st, 'letterPrev', gp.buttons[BTN.l2]?.pressed, letterJump(-1), { interval: LETTER_REPEAT_INTERVAL_MS });
    edgeRepeat(st, 'letterNext', gp.buttons[BTN.r2]?.pressed, letterJump(1), { interval: LETTER_REPEAT_INTERVAL_MS });
    bindCommonButtons(gp, st, {
        nav,
        onSelect: () => {
            const game = view[gamesPanelFocusIndex];
            if (!game) return;
            startGameLaunch({
                kind: 'retroarch', params: { system: gamesPanelSystem, path: game.path }, name: game.label, cover: game.cover, fromPanel: true,
            });
        },
        onBack: () => backFromRetroSystem(),
    });
}

// The root view: the (source-filtered) cover grid + the RetroArch system rows. ▲▼ = row, ◀▶ = column (a no-op on a system row),
// L2/R2 = switch the source, R3 = the sort order, Start/Options = refresh.
function handleRootViewInput(gp) {
    const total = gamesPanelVisibleRows.length;
    const st = gamesPanel.states;
    // `nGames` (the number of grid cells) only on an edge — a per-frame `filter` over the ~16,000-row ALL list would be a needless load.
    const nav = (dir, rep) => {
        const nGames = gamesPanelVisibleRows.filter(isGridRow).length;
        focusRow(gridNavIndex(gamesPanelFocusIndex, dir, { cols: gamesPanelGridCols, nGames, total }), rep);
    };
    edge(st, 'srcPrev', gp.buttons[BTN.l2]?.pressed, () => cycleSource(-1));
    edge(st, 'srcNext', gp.buttons[BTN.r2]?.pressed, () => cycleSource(1));
    edge(st, 'sort', gp.buttons[BTN.r3]?.pressed, () => cycleSortMode());
    edge(st, 'start', gp.buttons[BTN.start]?.pressed, () => refreshGamesLibrary()); // the key = the button (syncEdge reads BTN[key])
    bindCommonButtons(gp, st, { nav, onSelect: () => selectRootRow(), onBack: () => closeGamesPanel(gp) });
}

export function handleGamesPanelInput(gp) {
    if (gamesPanelSystem) handleSystemViewInput(gp);
    else handleRootViewInput(gp);
}
