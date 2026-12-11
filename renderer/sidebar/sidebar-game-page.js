// The GAME PAGE of the "game strip at the bottom" layout (Settings → Appearance, `gameStripBottom`): □ on a strip game opens it in place of
// the details popup, as the content view of the same section (sidebar-views.js asks `sidebarGamePageOpen()`). Its first screen, over the
// game's backdrop: the title art (or the name), the subtitle, the "Launch game" + "<launcher> open" buttons and the stats card (playtime,
// last played, achievements, screenshots) — the same focus zone as under the classic strip (sidebar-game-actions.js). ▼ = the rest of the
// page: the shared details view (games-panel-details.js) DOCKED into the content area — every row, sub-list and keyboard of the popup,
// unchanged; ▲ on its first row / ○ brings this screen back. ○ here = back to the strip (on the same tile); L2/R2 are off meanwhile.
// Background: docs/dev/renderer/sidebar.md#game-strip-at-the-bottom-and-the-game-page

import { activateGameZone, clampGameZone, gameZoneHint, stepGameZone } from './sidebar-game-actions.js';
import { sbDetailsFor, sidebarGameFacts } from './sidebar-game-details.js';
import { sbState } from './sidebar-menu.js';
import { renderSidebarHints, renderSidebarView } from './sidebar-render.js';
import { sbArtUrl, sbGameActionsHtml, sbGameStatsHtml, sbGameSubline } from './sidebar-strip-html.js';
import { feedback } from '../feedback.js';
import { gamesDetails } from '../games-panel/games-panel-details.js';
import { gamesHiddenGames } from '../games-panel/games-panel-filter.js';
import { tr } from '../i18n/i18n.js';
import { gameStripBottom } from '../settings/settings-simple-prefs.js';
import { rawHtml, safeHtml } from '../util.js';
/** @typedef {import('./sidebar-views.js').SidebarView} SidebarView */

/** The open page: the section it belongs to, that section's header title, the game (a strip tile) and the page's own focus.
 * @type {{ section: string, heading: () => string, tile: { type: 'game', entry: any }, st: import('./sidebar-game-actions.js').GameZoneState } | null} */
let sbPage = null;

/** Opens the page of a strip game (`heading` = the header title of the strip's section, kept while the page shows). */
export function openSidebarGamePage(entry, heading) {
    sbPage = { section: sbState.section, heading, tile: { type: 'game', entry }, st: { zone: 'actions', action: 0, shot: 0 } };
    renderSidebarView();
    renderSidebarHints();
}

/** Whether the page shows — it is dropped when the layout was switched back, the section changed or the game got hidden (details → Hide). */
export function sidebarGamePageOpen() {
    if (sbPage && (!gameStripBottom || sbPage.section !== sbState.section || gamesHiddenGames.has(sbPage.tile.entry.key))) sbPage = null;
    return !!sbPage;
}

function closeSidebarGamePage() {
    sbPage = null;
    feedback('back');
    renderSidebarView();
    renderSidebarHints();
}

// The first screen: the title art over the name (a broken logo file → the name again — sidebar-views.js wireSidebarIconFallbacks), the
// subtitle, the buttons, the stats card, and the "▼ more" cue at the bottom edge.
function gamePageHtml(tile, st) {
    const facts = sidebarGameFacts(sbDetailsFor(tile.entry));
    const logo = facts.logo ? safeHtml`<img class="sb-page-logo" data-logo-fallback src="${sbArtUrl(facts.logo)}" alt="" aria-hidden="true">` : '';
    const sub = sbGameSubline(tile, facts);
    return safeHtml`<div class="sb-page"><div class="sb-page-main"><div class="sb-page-head${logo ? ' has-logo' : ''}">${rawHtml(logo)}`
        + safeHtml`<h1 class="sb-game-title">${tile.entry.name}</h1></div>`
        + (sub ? safeHtml`<div class="sb-game-sub">${sub}</div>` : '')
        + safeHtml`<div class="sb-game-actions">${rawHtml(sbGameActionsHtml(tile, st))}</div></div>`
        + sbGameStatsHtml(tile, facts, st)
        + safeHtml`<div class="sb-page-more">▼ ${tr('sidebar.pageMore')}</div></div>`;
}

/** @type {SidebarView} */
export const sbGamePageView = {
    titleKey: null,
    get title() { return sbPage ? sbPage.heading() : ''; },
    render() {
        if (!sbPage) return '';
        clampGameZone(sbPage.st, sbPage.tile);
        return gamePageHtml(sbPage.tile, sbPage.st);
    },
    backdrop() {
        if (!sbPage) return null;
        const entry = sbPage.tile.entry;
        return sidebarGameFacts(sbDetailsFor(entry)).hero || entry.cover || null;
    },
    // ◀▶ = the buttons / screenshots (◀ at the first button does not open the menu), ▼ = the docked details below.
    move(dx, dy, repeated = false) {
        if (!sbPage) return null;
        if (dy > 0) {
            if (repeated) return null;
            feedback('nav');
            gamesDetails.open(sbPage.tile.entry, { docked: true });
            return null;
        }
        if (dy < 0) return null;
        return stepGameZone(sbPage.st, sbPage.tile, dx, repeated);
    },
    activate() { if (sbPage) activateGameZone(sbPage.st, sbPage.tile); },
    back() {
        if (!sbPage) return false;
        closeSidebarGamePage();
        return true;
    },
    locked: () => !!sbPage,
    layout: () => 'game-page',
    selected: () => (sbPage ? sbPage.tile : null),
    hints() {
        if (!sbPage) return [];
        return [gameZoneHint(sbPage.st), [null, 'sidebar.pageMore', '▼'], ['back', 'hint.back']];
    },
};
