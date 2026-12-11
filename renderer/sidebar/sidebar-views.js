// The sidebar layout's content views (index.html #sbView), one per menu section (sidebar-menu.js sidebarItems). A view:
//   titleKey | title  the header title (tr key, or ready text for a user-made section)
//   render()          HTML of the view (`focused` marks only while the menu is closed — `sbState.menuOpen`)
//   move(dx, dy, r)   a direction step: true = moved, false = blocked edge (◀ at the left edge → the menu opens), null = nothing happened
//   activate()        ✕ on the focused element;  alt() — △ (optional);  square() — □ (optional);  backdrop() — the image behind the view (optional)
//   squareHold()      held □ (optional — then a short □ fires on release); false = not handled
//   back()            a short ○ (optional): true = consumed, otherwise the menu opens;  locked() — true: L2/R2 + the global hints are off
//                     (the Favorites strip while a game is being moved — sidebar-favorites.js)
//   selected()        the selected strip tile (optional — the game strips; a details fetch redraws only if it is still selected)
//   layout()          the arrangement for the CSS, `body[data-sb-layout]` (optional — 'strip-bottom', 'game-page')
//   hints()           [[action, tr key], …] of the hint row (sidebar-home.js), besides the global ones
// Games: sidebar-games.js (`sbGamesView`); Favorites: sidebar-favorites.js (`sbFavoritesView`); a game collection: sidebar-collections.js; the
// game page opened from one of them ("game strip at the bottom" layout) stands in for its section: sidebar-game-page.js. Launchers,
// Multimedia and every user-made section: a launcher GRID (sidebar-launcher-grid.js `sidebarGridView`). This file: the view of a section id
// (the grid views cached), the content's gamepad input, the icon fallbacks after a render. Background: docs/dev/renderer/sidebar.md

import { sidebarCollectionView } from './sidebar-collections.js';
import { sbFavoritesView } from './sidebar-favorites.js';
import { sbGamePageView, sidebarGamePageOpen } from './sidebar-game-page.js';
import { sbGamesView } from './sidebar-games.js';
import { sidebarGridView } from './sidebar-launcher-grid.js';
import { openSidebarMenu, sbState } from './sidebar-menu.js';
import { renderSidebarHints, renderSidebarView } from './sidebar-render.js';
import { BTN, edge, edgeHold, edgeRepeat } from '../controller/controller-edge.js';
import { feedback } from '../feedback.js';
import { isGameCollectionId } from '../games-panel/games-panel-collections.js';
import { launcherUndoPending, undoLauncherRemoval } from '../home/launcher-remove-undo.js';
import { buttonStates } from '../state.js';
import { FALLBACK_ICON } from '../util.js';

/** @typedef {{ titleKey: string|null, title?: string|null, render: () => string, move: (dx: number, dy: number, repeated?: boolean) => boolean|null,
 *   activate: () => void, alt?: () => void, square?: () => void, squareHold?: () => boolean, back?: () => boolean, locked?: () => boolean,
 *   backdrop?: () => string|null, selected?: () => any, layout?: () => string|null, hints: () => string[][] }} SidebarView */

// The view of a section id: a game strip (favorites / recently played), or a launcher grid (built-in or user-made section). The grid views
// are built once per id and cached — `handleSidebarContentInput` asks for the view on every gamepad frame; `homeView.render()` (a sections /
// launchers / language change) drops them (`forgetSidebarGridViews`).
/** @type {Map<string, SidebarView>} */
const sbGridViews = new Map();
/** @returns {SidebarView} */
export function sidebarViewFor(id) {
    if (id === sbState.section && sidebarGamePageOpen()) return sbGamePageView;
    if (id === 'favorites') return sbFavoritesView;
    if (id === 'games') return sbGamesView;
    if (isGameCollectionId(id)) return sidebarCollectionView(id);
    if (!sbGridViews.has(id)) sbGridViews.set(id, sidebarGridView(id));
    return sbGridViews.get(id);
}

export function forgetSidebarGridViews() {
    sbGridViews.clear();
}

// After a render: a broken / missing launcher icon → the shared FALLBACK_ICON (no broken-image sign); a broken game logo (the selected
// game card, sidebar-strip-html.js) → dropped, the card shows the name again.
export function wireSidebarIconFallbacks(el) {
    el.querySelectorAll('img[data-icon-fallback]').forEach((node) => {
        const img = /** @type {HTMLImageElement} */ (node);
        img.addEventListener('error', () => { img.src = FALLBACK_ICON; }, { once: true });
    });
    el.querySelectorAll('img[data-logo-fallback]').forEach((node) => {
        node.addEventListener('error', () => {
            if (node.parentElement) node.parentElement.classList.remove('has-logo');
            node.remove();
        }, { once: true });
    });
}

// Gamepad while the content has the focus (the menu is closed). ◀ at the left edge opens the menu (not on a held repeat); ○ is NOT read
// here (sidebar-home.js `onBack`).
export function handleSidebarContentInput(gp) {
    const view = sidebarViewFor(sbState.section);
    const step = (dx, dy, repeated) => {
        const moved = view.move(dx, dy, repeated);
        if (moved === false && dx < 0 && !repeated) { openSidebarMenu(); return; }
        if (!moved) return;
        feedback('nav', { repeated });
        renderSidebarView();
        renderSidebarHints();
    };
    edgeRepeat(buttonStates, 'left', gp.buttons[BTN.left]?.pressed, (r) => step(-1, 0, r));
    edgeRepeat(buttonStates, 'right', gp.buttons[BTN.right]?.pressed, (r) => step(1, 0, r));
    edgeRepeat(buttonStates, 'up', gp.buttons[BTN.up]?.pressed, (r) => step(0, -1, r));
    edgeRepeat(buttonStates, 'down', gp.buttons[BTN.down]?.pressed, (r) => step(0, 1, r));
    edge(buttonStates, 'cross', gp.buttons[BTN.cross]?.pressed, () => view.activate());
    // △ right after a card-menu launcher removal = UNDO (the toast promises it — renderer/home/card-menu.js).
    edge(buttonStates, 'triangle', gp.buttons[BTN.triangle]?.pressed, () => {
        if (launcherUndoPending()) { feedback('nav'); undoLauncherRemoval(); return; }
        if (view.alt) view.alt();
    });
    const square = () => { if (view.square) view.square(); };
    if (view.squareHold) edgeHold(buttonStates, 'square', gp.buttons[BTN.square]?.pressed, { onTap: square, onHold: () => view.squareHold() });
    else edge(buttonStates, 'square', gp.buttons[BTN.square]?.pressed, square);
}

