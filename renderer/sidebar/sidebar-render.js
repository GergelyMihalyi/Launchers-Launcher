// The sidebar home screen's DRAWING: the content view of the active section into #sbView (an identical redraw skipped), its title,
// ambient glow and backdrop, and the button hint row — the menu + view + hints together in `renderSidebar()`. Called by the views
// and by the `homeView` registration (sidebar-home.js). Background: docs/dev/renderer/sidebar.md

import { showSidebarBackdrop } from './sidebar-backdrop.js';
import { renderSidebarMenu, sbState, sidebarItems } from './sidebar-menu.js';
import { placeStripTrack, stripDrawnOffset } from './sidebar-strip-scroll.js';
import { sidebarViewFor, wireSidebarIconFallbacks } from './sidebar-views.js';
import { activeControllerType, hintChipsHtml } from '../controller/controller-labels.js';
import { isGameCollectionId } from '../games-panel/games-panel-collections.js';
import { tr } from '../i18n/i18n.js';
import { $ } from '../util.js';

// The last HTML written into #sbView: an identical redraw (most of the ~16 that follow a game's end — the session, running and
// recent-list pushes) does not rebuild the tiles and their cover images. Nothing else rebuilds #sbView (the bottom strip's track only
// gets its place — sidebar-strip-scroll.js).
let sbViewHtml = null;

export function renderSidebarView() {
    const view = sidebarViewFor(sbState.section);
    const el = $('sbView');
    if (!el) return;
    const html = view.render();
    const from = stripDrawnOffset(el); // the bottom strip's drawn place: a step slides on from there
    if (html !== sbViewHtml) {
        el.innerHTML = html;
        sbViewHtml = html;
        wireSidebarIconFallbacks(el);
    }
    $('sbTitle').textContent = view.titleKey ? tr(view.titleKey) : view.title;
    // The ambient glow color: per built-in section; a user-made section / a game collection has its own.
    document.body.dataset.sbSection = sbState.section.startsWith('section-') ? 'custom' : (isGameCollectionId(sbState.section) ? 'collection' : sbState.section);
    // The view's own arrangement for the CSS (the game strip at the bottom, the game page — styles/sidebar/07-, 08-…).
    document.body.dataset.sbLayout = (view.layout && view.layout()) || '';
    // The bottom strip keeps the selection in its middle while the tiles slide (sidebar-strip-scroll.js); elsewhere the focus is scrolled in.
    const f = el.querySelector('.focused');
    if (!placeStripTrack(el, sbState.section, from) && f) f.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // The view's backdrop image (the games view: the selected game's art), darkened by the CSS; none → the ambient glow. At the bottom
    // strip a new game's art fades in over the old one (sidebar-backdrop.js).
    const layout = document.body.dataset.sbLayout;
    showSidebarBackdrop(view.backdrop ? view.backdrop() : null, layout === 'strip-bottom');
}

// The hint row (bottom right): the focused zone's own actions + the global back (controller-labels.js `hintChipsHtml`). The glyphs follow the controller type; the
// `data-pad` attribute picks the button colors (styles/sidebar/04-sidebar-grids.css).
export function renderSidebarHints() {
    const el = $('sbHints');
    if (!el) return;
    const view = sidebarViewFor(sbState.section);
    const rows = sbState.menuOpen
        ? [
            [null, 'sidebar.hintNav', '▲▼'], ['confirm', 'sidebar.hintOpen'],
            ...((sidebarItems()[sbState.menuFocus] || {}).custom ? [['alt', 'sidebar.hintEditSection']] : []),
            ['back', 'sidebar.hintCloseMenu'],
        ]
        : (view.locked && view.locked() ? view.hints() : [
            ...view.hints(),
            [null, 'sidebar.hintSection', 'L2/R2'],
            ['back', 'sidebar.hintMenu'],
        ]);
    el.dataset.pad = activeControllerType();
    // The docked Settings' and the game page's docked details' own hint rows use the same filled circles (styles/sidebar/04-sidebar-grids.css).
    for (const id of ['settingsPanelHint', 'gamesDetailsHint']) {
        const hint = $(id);
        if (hint) hint.dataset.pad = el.dataset.pad;
    }
    el.innerHTML = hintChipsHtml(rows, 'sb-hint');
}

export function renderSidebar() {
    renderSidebarMenu();
    renderSidebarView();
    renderSidebarHints();
}
