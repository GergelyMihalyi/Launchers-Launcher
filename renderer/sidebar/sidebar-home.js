// The SIDEBAR home screen: registers the sidebar layout as `homeView` (`setHomeView`, the contract is in renderer/state.js) — the left menu
// (sidebar-menu.js) + the content view of the active section (sidebar-views.js) + the button hint row. Input: the menu OR the content has
// the focus; a short ○ = back (content → opens the menu, menu → closes it), L2/R2 = previous / next section, Select / Start / held ○ stay
// global (gamepad.js). Background: docs/dev/renderer/sidebar.md

import { refreshSidebarGames } from './sidebar-games.js';
import { closeSidebarMenu, handleSidebarMenuInput, openSidebarMenu, sbState, sidebarMenuActivate, sidebarMenuMove, sidebarSwitchSection } from './sidebar-menu.js';
import { renderSidebar, renderSidebarHints, renderSidebarView } from './sidebar-render.js';
import { handleSectionPopupInput, sectionPopup } from './sidebar-sections.js';
import { handleShotViewerInput, shotViewer } from './sidebar-shot-viewer.js';
import { refreshSidebarGameCounts } from './sidebar-launcher-grid.js';
import { forgetSidebarGridViews, handleSidebarContentInput, sidebarViewFor } from './sidebar-views.js';
import { BTN, edge, synthPadFrame } from '../controller/controller-edge.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { buttonStates, homeView, setHomeView } from '../state.js';
import { $ } from '../util.js';

let sbInited = false;

// A `locked` view (a favorite being moved — sidebar-favorites.js) keeps L2/R2 from switching the section.
function handleSidebarInput(gp) {
    const view = sidebarViewFor(sbState.section);
    const locked = !sbState.menuOpen && !!view.locked && view.locked();
    edge(buttonStates, 'l2', gp.buttons[BTN.l2]?.pressed, () => { if (!locked) sidebarSwitchSection(-1); });
    edge(buttonStates, 'r2', gp.buttons[BTN.r2]?.pressed, () => { if (!locked) sidebarSwitchSection(1); });
    if (sbState.menuOpen) handleSidebarMenuInput(gp);
    else handleSidebarContentInput(gp);
}

// A short ○: the menu closes / the content's "back" is the menu — unless the view consumes it (`back()`: a favorite's move is cancelled).
export function sidebarBack() {
    if (sbState.menuOpen) { closeSidebarMenu(); return; }
    const view = sidebarViewFor(sbState.section);
    if (view.back && view.back()) return;
    openSidebarMenu();
}

// Keyboard fallback (renderer/main.js, no overlay open): arrows / Enter / Esc like the pad; true = consumed.
export function sidebarKey(e) {
    const k = e.key;
    // The own popups (the section form, the screenshot viewer): the keys as a synthetic pad press + release (the `cardMenuKey` pattern of
    // renderer/main.js).
    const popup = homeView.overlays.find((o) => o.isOpen());
    if (popup) {
        const btn = { ArrowUp: BTN.up, ArrowDown: BTN.down, ArrowLeft: BTN.left, ArrowRight: BTN.right, Enter: BTN.cross, ' ': BTN.cross, Escape: BTN.circle }[k];
        if (btn === undefined) return true;
        popup.handle(synthPadFrame(btn, true));
        setTimeout(() => { if (popup.isOpen()) popup.handle(synthPadFrame(btn, false)); }, 0);
        return true;
    }
    if (k === 'Escape') { sidebarBack(); return true; }
    if (sbState.menuOpen) {
        if (k === 'ArrowUp') sidebarMenuMove(-1, false);
        else if (k === 'ArrowDown') sidebarMenuMove(1, false);
        else if (k === 'Enter' || k === ' ' || k === 'ArrowRight') sidebarMenuActivate();
        else return false;
        return true;
    }
    const view = sidebarViewFor(sbState.section);
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
    if (dir) {
        const moved = view.move(dir[0], dir[1], false);
        if (moved === false && dir[0] < 0) openSidebarMenu();
        else if (moved) { feedback('nav'); renderSidebarView(); renderSidebarHints(); }
        return true;
    }
    if (k === 'Enter' || k === ' ') { view.activate(); return true; }
    if (k === 't' && view.alt) { view.alt(); return true; }
    if (k === 'd' && view.square) { view.square(); return true; }
    if (k === 'm' && view.squareHold) { view.squareHold(); return true; }
    return false;
}

setHomeView({
    tipId: 'sidebarHome', // renderer/home/tips.js
    init() {
        sbInited = true;
        renderSidebar();
        refreshSidebarGames();
    },
    // A full redraw also rebuilds the cached grid views (a user-made section renamed / deleted, the language — sidebar-views.js).
    render() { if (sbInited) { forgetSidebarGridViews(); renderSidebar(); } },
    // The running badges + the recently played list (a session start / end changes both).
    refreshRunning() { if (sbInited) { renderSidebarView(); refreshSidebarGames(); } },
    refreshContinue() { if (sbInited) refreshSidebarGames(); },
    onLaunchStart() { if (sbInited) renderSidebarView(); },
    onSessionChanged() { if (sbInited) { renderSidebarView(); renderSidebarHints(); } },
    // A pin / unpin (the details view, the Games panel) — `gamesPanelFavorites` is already fresh. (A game collection's change redraws
    // through `render()` — games-panel-collections.js `applyGameCollections`.)
    onFavoritesChanged() { if (sbInited && sbState.section === 'favorites') { renderSidebarView(); renderSidebarHints(); } },
    // The tiles' "N games" subtitle (sidebar-launcher-grid.js) — past its once-a-minute throttle.
    refreshGameCounts() { if (sbInited) refreshSidebarGameCounts(true); },
    renderHints() { renderSidebarHints(); },
    applyStaticLabels() {
        const menu = $('sbMenu');
        if (menu) menu.setAttribute('aria-label', tr('sidebar.menu'));
    },
    // The home screen's own popups (the section create / manage popup, sidebar-sections.js; the zoomed screenshot viewer,
    // sidebar-shot-viewer.js) — in overlay-stack.js OVERLAY_STACK.
    overlays: [
        { isOpen: () => sectionPopup.isOpen(), handle: (gp) => handleSectionPopupInput(gp) },
        { isOpen: () => shotViewer.isOpen(), handle: (gp) => handleShotViewerInput(gp) },
    ],
    handleInput: handleSidebarInput,
    onBack: sidebarBack,
    handleKey: sidebarKey,
});
