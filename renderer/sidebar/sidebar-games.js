// The sidebar layout's GAME STRIP views (one factory, `createSidebarStripView`): GAMES = the "Recently played" strip — the running game
// ("back to it") + the recently played games of every launcher (`get-continue-games`) + the closing "All
// games" tile (the Games panel) — the view shown at startup; FAVORITES (the TOP menu row, sidebar-favorites.js) and every game collection
// (sidebar-collections.js) are strips of the same factory.
// The SELECTED game is a landscape card (the Steam hero / the Heroic `art_cover` when the details have one, otherwise its portrait cover on
// a blurred fill; a text-less hero with its `logo` — Steam, RecompLauncher — shows that title art instead of the name), the screen's
// backdrop is the same image, sharp + darkened, and below: name, source · developer, description (≤ 3
// lines), "Launch game" + "<launcher> open" buttons (▼ goes there), playtime + last played (`get-game-details`, fetched lazily per game).
// Plus genres · year, the achievement progress and up to 3 screenshot thumbnails + "+N" (only the ones the launcher / emulator saved
// itself — Steam: lib/games/metadata/steam-metadata.js, the emulators: emulator-screenshots.js), when the details have them; what has
// no data is not shown. The thumbnails are a focus zone of their own
// (▶ past the last button — the zone is sidebar-game-actions.js): ✕ = the zoomed viewer (sidebar-shot-viewer.js) over ALL the game's
// screenshots. □ = the full details overlay (games-panel-details.js), △ = the Games panel.
// "Game strip at the bottom" (Settings → Appearance, `gameStripBottom`): the same strip at the bottom of the screen with only the art above
// it — the selected game's name above its tile, the selection held in the middle while the tiles slide (sidebar-strip-scroll.js), no
// info block, ▼ does nothing — and □ opens the game's own page (sidebar-game-page.js) instead of the details overlay.
// The selected game's details (the `get-game-details` cache + the facts shown from it): sidebar-game-details.js; the strip's HTML (the
// tiles, the info block, its buttons): sidebar-strip-html.js.
// Background: docs/dev/renderer/sidebar.md

import { activateGameZone, clampGameZone, gameZoneHint, stepGameZone } from './sidebar-game-actions.js';
import { sbDetailsCache, sbDetailsStale, sidebarGameFacts } from './sidebar-game-details.js';
import { openSidebarGamePage } from './sidebar-game-page.js';
import { sbState } from './sidebar-menu.js';
import { renderSidebarHints, renderSidebarView } from './sidebar-render.js';
import { sbCaptionedTileHtml, sbGameActions, sbGameInfoHtml, sbTileHtml } from './sidebar-strip-html.js';
import { feedback } from '../feedback.js';
import { loadGameCollections } from '../games-panel/games-panel-collections.js';
import { gamesDetails } from '../games-panel/games-panel-details.js';
import { loadFavoriteGames } from '../games-panel/games-panel-favorites.js';
import { gamesHiddenGames } from '../games-panel/games-panel-filter.js';
import { openGamesPanel } from '../games-panel/games-panel.js';
import { tr } from '../i18n/i18n.js';
import { gameStripBottom } from '../settings/settings-simple-prefs.js';
import { activeSessionInfo } from '../state.js';
import { ignoreError, rawHtml, safeHtml } from '../util.js';
/** @typedef {import('./sidebar-views.js').SidebarView} SidebarView */

export let sbRecentGames = [];      // the `get-continue-games` list (the favorites are the Games panel's `gamesPanelFavorites`, loadFavoriteGames)

// The strip's tiles in order; `hidden` = the individually hidden games' keys (details → Hide drops the game from here too). Pure
// (test/sidebar/sidebar-games.test.js).
export function sidebarGameTiles(recent, session, hidden = null) {
    const tiles = [];
    if (session && session.name) tiles.push({ type: 'resume', name: session.name, cover: session.cover || null, launcherId: session.appId || null });
    for (const entry of Array.isArray(recent) ? recent : []) {
        if (entry && entry.key && entry.name && !(hidden && hidden.has(entry.key))) tiles.push({ type: 'game', entry });
    }
    tiles.push({ type: 'all' });
    return tiles;
}

// The favorites strip: the pinned games (a hidden one left out, like on the recent strip) + "All games". Pure.
export function sidebarFavoriteTiles(favorites, hidden = null) {
    return sidebarGameTiles(favorites, null, hidden);
}

// The strips' data (startup, a session start / end, a cover-download push): the recent list + the favorites + the game collections
// (redrawn by `applyGameCollections` when they changed). The details already shown are only marked stale (see `sbDetailsStale`).
export function refreshSidebarGames() {
    for (const key of sbDetailsCache.keys()) sbDetailsStale.add(key);
    const redraw = (id) => { if (sbState.section === id) { renderSidebarView(); renderSidebarHints(); } };
    window.launcher.getContinueGames().then((list) => {
        sbRecentGames = Array.isArray(list) ? list : [];
        redraw('games');
    }).catch(ignoreError);
    loadFavoriteGames().then(() => redraw('favorites')).catch(ignoreError);
    loadGameCollections().catch(ignoreError);
}

/**
 * A game strip view: `tiles()` = the strip (sidebarGameTiles shape), `labelKey` = the label above it, `emptyKey` = a note under the strip
 * when it holds no game (only "All games"); `title()` = a ready header title instead of `titleKey` (a game collection's name). Its focus
 * is its own `state` ({ focus, zone: 'strip' | 'actions' | 'shots', action, shot }) — the screenshots sit right of the buttons: ▶ past
 * the last button enters them, ◀ from the first goes back, ▲ = the strip.
 * `reorder` (optional — the Favorites, sidebar-favorites.js) = the manual move: held □ picks the game up (`grab`), then ◀▶ = `step`,
 * ✕ / □ = `drop`, ○ = `cancel`; `moving()` = the key being moved (its tile keeps the focus) — the view is `locked` meanwhile.
 * @param {{ titleKey: string|null, labelKey: string, tiles: () => any[], emptyKey?: string|null, title?: (() => string)|null,
 *   reorder?: { moving: () => string|null, grab: (entry: any) => void, step: (dx: number) => boolean, drop: () => void, cancel: () => void }|null }} opts
 * @returns {SidebarView & { state: { focus: number, zone: string, action: number, shot: number }, tiles: () => any[], selected: () => any }}
 */
export function createSidebarStripView({ titleKey, labelKey, tiles, emptyKey = null, title = null, reorder = null }) {
    const st = { focus: 0, zone: 'strip', action: 0, shot: 0 };
    const selected = () => {
        const list = tiles();
        if (st.focus >= list.length) st.focus = list.length - 1;
        return list[st.focus];
    };
    const moving = () => (reorder ? reorder.moving() : null);
    // After a move step / a cancel the focus follows the moved game.
    const focusKey = (key) => {
        const i = tiles().findIndex((t) => t.type === 'game' && t.entry.key === key);
        if (i >= 0) st.focus = i;
    };
    const redraw = () => { renderSidebarView(); renderSidebarHints(); };
    const heading = () => (title ? title() : tr(titleKey));
    return {
        titleKey,
        get title() { return title ? title() : null; },
        state: st,
        tiles,
        selected,
        render() {
            const list = tiles();
            const sel = selected();
            if (!clampGameZone(st, sel) || gameStripBottom) st.zone = 'strip'; // at the bottom: the strip is the only zone
            const mk = moving();
            const strip = list.map((t, i) => {
                const html = sbTileHtml(t, i === st.focus, !sbState.menuOpen && st.zone === 'strip' && i === st.focus, !!mk && t.type === 'game' && t.entry.key === mk);
                return gameStripBottom && i === st.focus ? sbCaptionedTileHtml(t, html) : html; // at the bottom: the name above the selected tile
            }).join('');
            const empty = emptyKey && !list.some((t) => t.type !== 'all') ? safeHtml`<p class="sb-empty">${tr(emptyKey)}</p>` : '';
            // at the bottom only the art; the tiles on a track that slides under the selection (sidebar-strip-scroll.js)
            if (gameStripBottom) return safeHtml`<div class="sb-strip"><div class="sb-strip-track">${rawHtml(strip)}</div></div>` + empty;
            return safeHtml`<div class="sb-section-label">${tr(labelKey)}</div><div class="sb-strip">${rawHtml(strip)}</div>` + empty + sbGameInfoHtml(sel, st);
        },
        backdrop() {
            const sel = selected();
            if (!sel || sel.type === 'all') return null;
            if (sel.type === 'resume') return sel.cover;
            const facts = sidebarGameFacts(sbDetailsCache.get(sel.entry.key));
            return facts.hero || sel.entry.cover || null;
        },
        move(dx, dy, repeated = false) {
            const list = tiles();
            const mk = moving();
            if (mk) {
                if (!dx || !reorder.step(dx)) return null;
                focusKey(mk);
                return true;
            }
            if (st.zone === 'shots' || st.zone === 'actions') {
                if (dy < 0) { st.zone = 'strip'; return true; }
                return stepGameZone(st, list[st.focus], dx, repeated);
            }
            if (dy > 0) {
                if (gameStripBottom || !sbGameActions(list[st.focus]).length) return null;
                st.zone = 'actions';
                st.action = 0;
                return true;
            }
            if (!dx) return null;
            const next = st.focus + dx;
            if (next < 0) return false;
            if (next >= list.length) return null;
            st.focus = next;
            return true;
        },
        activate() {
            if (moving()) { reorder.drop(); redraw(); return; }
            const tile = selected();
            if (!tile) return;
            if (tile.type === 'all') { feedback('nav'); openGamesPanel(); return; }
            activateGameZone(st, tile);
        },
        // △ = the full game list (the Games panel); □ = the focused game's details overlay (at the bottom: its page).
        alt() { if (!moving()) { feedback('nav'); openGamesPanel(); } },
        square() {
            if (moving()) { reorder.drop(); redraw(); return; }
            const tile = selected();
            if (!tile || tile.type !== 'game' || !tile.entry.kind) return;
            feedback('nav');
            if (gameStripBottom) openSidebarGamePage(tile.entry, heading);
            else gamesDetails.open(tile.entry);
        },
        // Held □ = pick the game up (only with `reorder`); false = not handled (the release is then a plain □).
        squareHold: reorder ? () => {
            const tile = selected();
            if (moving() || !tile || tile.type !== 'game') return false;
            reorder.grab(tile.entry);
            st.zone = 'strip';
            redraw();
            return true;
        } : undefined,
        // A short ○ while moving = cancel (true = consumed; otherwise ○ is the menu — sidebar-home.js sidebarBack).
        back() {
            const mk = moving();
            if (!mk) return false;
            reorder.cancel();
            focusKey(mk);
            redraw();
            return true;
        },
        locked: () => !!moving(),
        layout: () => (gameStripBottom ? 'strip-bottom' : null),
        hints() {
            if (moving()) return [[null, 'hint.move', '◀▶'], ['confirm', 'hint.drop'], ['back', 'sidebar.hintCancelMove']];
            const tile = selected();
            if (!tile || tile.type === 'all') return [['confirm', 'sidebar.hintOpen']];
            const all = ['menu', 'sidebar.allGames'];
            if (st.zone === 'shots' || st.zone === 'actions') return [gameZoneHint(st), all];
            if (tile.type === 'resume') return [['confirm', 'sidebar.hintResume'], all];
            const details = ['alt', gameStripBottom ? 'sidebar.hintGamePage' : 'sidebar.hintDetails'];
            if (reorder && tile.type === 'game') return [['confirm', 'sidebar.hintLaunch'], details, ['alt', 'sidebar.hintMoveHold'], all];
            return [['confirm', 'sidebar.hintLaunch'], details, all];
        },
    };
}

export const sbGamesView = createSidebarStripView({
    titleKey: 'sidebar.games',
    labelKey: 'sidebar.recent',
    tiles: () => sidebarGameTiles(sbRecentGames, activeSessionInfo, gamesHiddenGames),
});

