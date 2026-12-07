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
// (▶ past the last button): ✕ = the zoomed viewer (sidebar-shot-viewer.js) over ALL the game's screenshots. □ = the full details overlay
// (games-panel-details.js), △ = the Games panel.
// The selected game's details (the `get-game-details` cache + the facts shown from it): sidebar-game-details.js.
// Background: docs/dev/renderer/sidebar.md

import { sbDetailsCache, sbDetailsFor, sbDetailsStale, sbTileShotSlots, sidebarGameFacts, sidebarLastPlayed } from './sidebar-game-details.js';
import { sbState } from './sidebar-menu.js';
import { renderSidebarHints, renderSidebarView } from './sidebar-render.js';
import { openShotViewer } from './sidebar-shot-viewer.js';
import { feedback } from '../feedback.js';
import { launchLauncher, launchRecentGame, resumeRunningGame } from '../gamepad.js';
import { gameCoverBadges } from '../games-panel/games-panel-badges.js';
import { loadGameCollections } from '../games-panel/games-panel-collections.js';
import { gamesDetails } from '../games-panel/games-panel-details.js';
import { loadFavoriteGames } from '../games-panel/games-panel-favorites.js';
import { gamesHiddenGames } from '../games-panel/games-panel-filter.js';
import { gameOptionsKey } from '../games-panel/games-panel-game-features.js';
import { openGamesPanel } from '../games-panel/games-panel.js';
import { tr } from '../i18n/i18n.js';
import { activeSessionInfo, launchers } from '../state.js';
import { fileUrl, formatDate, formatDuration, ignoreError, rawHtml, safeHtml } from '../util.js';
/** @typedef {import('./sidebar-views.js').SidebarView} SidebarView */

export let sbRecentGames = [];      // the `get-continue-games` list (the favorites are the Games panel's `gamesPanelFavorites`, loadFavoriteGames)

const SIDEBAR_GAMES_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="9" rx="1.5"/><rect x="3" y="15" width="7" height="6" rx="1.5"/><rect x="14" y="15" width="7" height="6" rx="1.5"/></svg>`;
const SIDEBAR_PLAY_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>';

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

// The launcher a "recently played" entry belongs to (the "<launcher> open" button): `custom` → its `launcherId`, every other kind IS
// the launcher id (steam / heroic / lutris / retroarch / the registry emulators). Pure.
export function gameLauncherIdOf(entry) {
    if (!entry) return null;
    if (entry.kind === 'custom') return (entry.params && entry.params.launcherId) || null;
    return entry.kind || null;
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

// The buttons under the selected game's details.
/** @returns {Array<{ id: string, label: string, primary?: boolean, launcherId?: string }>} */
function sbGameActions(tile) {
    if (!tile || tile.type === 'all') return [];
    if (tile.type === 'resume') return [{ id: 'resume', label: tr('sidebar.resumeGame'), primary: true }];
    /** @type {Array<{ id: string, label: string, primary?: boolean, launcherId?: string }>} */
    const rows = [{ id: 'launch', label: tr('sidebar.launchGame'), primary: true }];
    const lid = gameLauncherIdOf(tile.entry);
    const l = lid ? launchers.find((x) => x.id === lid) : null;
    if (l) rows.push({ id: 'launcher', label: tr('sidebar.openLauncher', { name: l.name }), launcherId: l.id });
    return rows;
}

export function sbArtUrl(p) {
    return p ? (/^(file|https?):/.test(p) ? p : fileUrl(p)) : '';
}

// `moving` = the tile picked up for a manual move (the Favorites strip's held □ — sidebar-favorites.js).
function sbTileHtml(tile, selected, focused, moving = false) {
    const cls = `${selected ? ' selected' : ''}${focused ? ' focused' : ''}${moving ? ' moving' : ''}`;
    if (tile.type === 'all') {
        const label = tr('sidebar.allGames');
        return safeHtml`<div class="sb-tile sb-tile-all${cls}" aria-label="${label}">${rawHtml(SIDEBAR_GAMES_ICON)}<span class="sb-tile-label">${label}</span></div>`;
    }
    const name = tile.type === 'resume' ? tile.name : tile.entry.name;
    const cover = tile.type === 'resume' ? tile.cover : tile.entry.cover;
    const facts = selected && tile.type === 'game' ? sidebarGameFacts(sbDetailsFor(tile.entry)) : null;
    const hero = facts && facts.hero;
    const logo = hero ? facts.logo : null;
    let tag = tile.type === 'resume' ? safeHtml`<span class="sb-tile-tag">${tr('sidebar.running')}</span>` : gameCoverBadges(gameOptionsKey(tile.entry));
    if (moving) tag = safeHtml`<span class="sb-tile-tag">◀ ${tr('sidebar.movingTag')} ▶</span>`;
    let art = '';
    if (selected && hero) art = safeHtml`<img class="sb-tile-art" src="${sbArtUrl(hero)}" alt="" aria-hidden="true">`;
    else if (selected && cover) {
        art = safeHtml`<img class="sb-tile-fill" src="${sbArtUrl(cover)}" alt="" aria-hidden="true"><img class="sb-tile-art contain" src="${sbArtUrl(cover)}" alt="" aria-hidden="true">`;
    } else if (cover) art = safeHtml`<img class="sb-tile-art" src="${sbArtUrl(cover)}" alt="" aria-hidden="true">`;
    // the title art in the name's place (a broken file → the name again: sidebar-views.js wireSidebarIconFallbacks)
    const logoHtml = selected && logo ? safeHtml`<img class="sb-tile-logo" data-logo-fallback src="${sbArtUrl(logo)}" alt="" aria-hidden="true">` : '';
    const artCls = `${cover || hero ? '' : ' noart'}${logoHtml ? ' has-logo' : ''}`;
    const label = moving ? tr('sidebar.movingLabel', { name }) : name;
    return safeHtml`<div class="sb-tile sb-tile-game${cls}${artCls}" aria-label="${label}">${rawHtml(art)}${rawHtml(tag)}${rawHtml(logoHtml)}<span class="sb-tile-name">${name}</span></div>`;
}

function sbGameInfoHtml(tile, st) {
    if (!tile || tile.type === 'all') return '';
    const entry = tile.type === 'game' ? tile.entry : null;
    const facts = sidebarGameFacts(entry ? sbDetailsFor(entry) : null);
    const lid = tile.type === 'game' ? gameLauncherIdOf(entry) : tile.launcherId;
    const l = lid ? launchers.find((x) => x.id === lid) : null;
    // The design's "genre · year" line: the launcher, the (first two) genres, the year, the developer — whatever is known.
    const sub = [l ? l.name : null, ...facts.genres.slice(0, 2), facts.year ? String(facts.year) : null, facts.developer || null,
        tile.type === 'resume' ? tr('sidebar.running') : null].filter(Boolean).join(' · ');
    const actions = sbGameActions(tile).map((a, i) => {
        const focused = !sbState.menuOpen && st.zone === 'actions' && i === st.action ? ' focused' : '';
        if (a.primary) return safeHtml`<div class="sb-btn sb-btn-primary${focused}">${rawHtml(SIDEBAR_PLAY_ICON)}${a.label}</div>`;
        return safeHtml`<div class="sb-btn${focused}"><span class="sb-btn-tag">${tr('sidebar.launcherTag')}</span>${a.label}</div>`;
    }).join('');
    const stats = [];
    if (facts.playtimeMs > 0) stats.push([tr('sidebar.playtime'), formatDuration(facts.playtimeMs)]);
    const last = sidebarLastPlayed(facts.lastMs || (entry && entry.lastLaunchedAt ? Date.parse(entry.lastLaunchedAt) : 0));
    if (last) stats.push([tr('sidebar.lastPlayed'), last.date ? formatDate(new Date(last.date)) : tr(last.key, { n: last.n })]);
    const statItems = stats.map(([k, v]) => safeHtml`<div class="sb-stat"><div class="sb-stat-label">${k}</div><div class="sb-stat-value">${v}</div></div>`);
    const rows = [];
    if (statItems.length) rows.push(safeHtml`<div class="sb-stat-row">${rawHtml(statItems.join(''))}</div>`);
    const ach = facts.achievements;
    if (ach) {
        const pct = Math.round((ach.achieved / ach.total) * 100);
        rows.push(safeHtml`<div><div class="sb-stat-label sb-stat-split"><span>${tr('sidebar.achievements')}</span><span class="sb-stat-count">${ach.achieved} / ${ach.total}</span></div>`
            + safeHtml`<div class="sb-progress"><div class="sb-progress-fill" style="width: ${pct}%"></div></div></div>`);
    }
    const shots = facts.screenshots;
    if (shots) {
        const shotFocus = !sbState.menuOpen && st.zone === 'shots' ? st.shot : -1;
        const thumbs = shots.thumbs.map((t, i) => {
            const label = tr('sidebar.shotLabel', { i: i + 1, n: shots.count });
            // An emulator's thumbnail is the full-size file (no thumbnail copies) — decoded off the main thread.
            return safeHtml`<img class="sb-shot${i === shotFocus ? ' focused' : ''}" src="${sbArtUrl(t)}" alt="" decoding="async" aria-label="${label}">`;
        }).join('');
        // "+N": focusable only when the viewer can show more than the thumbnails (`full` is capped, `count` is the real number).
        const moreN = shots.count - shots.thumbs.length;
        const moreCls = shotFocus === shots.thumbs.length ? ' focused' : '';
        const more = moreN > 0 ? safeHtml`<div class="sb-shot sb-shot-more${moreCls}">+${moreN}</div>` : '';
        rows.push(safeHtml`<div><div class="sb-stat-label">${tr('sidebar.screenshots')}</div><div class="sb-shots">${rawHtml(thumbs + more)}</div></div>`);
    }
    const statsHtml = rows.length ? safeHtml`<div class="sb-game-stats">${rawHtml(rows.join(''))}</div>` : '';
    const name = tile.type === 'game' ? entry.name : tile.name;
    return safeHtml`<div class="sb-game-info"><div class="sb-game-main"><h1 class="sb-game-title">${name}</h1>`
        + (sub ? safeHtml`<div class="sb-game-sub">${sub}</div>` : '')
        + (facts.description ? safeHtml`<p class="sb-game-desc">${facts.description}</p>` : '')
        + `<div class="sb-game-actions">${actions}</div></div>${statsHtml}</div>`;
}

/**
 * A game strip view: `tiles()` = the strip (sidebarGameTiles shape), `labelKey` = the label above it, `emptyKey` = a note under the strip
 * when it holds no game (only "All games"); `title()` = a ready header title instead of `titleKey` (a game collection's name). Its focus is its own `state` ({ focus, zone: 'strip' | 'actions' | 'shots', action, shot }) —
 * the screenshots sit right of the buttons: ▶ past the last button enters them, ◀ from the first goes back, ▲ = the strip.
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
    return {
        titleKey,
        get title() { return title ? title() : null; },
        state: st,
        tiles,
        selected,
        render() {
            const list = tiles();
            const sel = selected();
            if (!sbGameActions(sel).length) st.zone = 'strip';
            if (st.zone === 'shots') {
                const n = sbTileShotSlots(sel).length;
                if (!n) { st.zone = 'actions'; st.action = 0; } else if (st.shot >= n) st.shot = n - 1;
            }
            const mk = moving();
            const strip = list.map((t, i) => sbTileHtml(t, i === st.focus, !sbState.menuOpen && st.zone === 'strip' && i === st.focus,
                !!mk && t.type === 'game' && t.entry.key === mk)).join('');
            const empty = emptyKey && !list.some((t) => t.type !== 'all') ? safeHtml`<p class="sb-empty">${tr(emptyKey)}</p>` : '';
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
            if (st.zone === 'shots') {
                if (dy < 0) { st.zone = 'strip'; return true; }
                if (!dx) return null;
                const next = st.shot + dx;
                if (next < 0) {
                    if (repeated) return null;
                    st.zone = 'actions';
                    st.action = Math.max(0, sbGameActions(list[st.focus]).length - 1);
                    return true;
                }
                if (next >= sbTileShotSlots(list[st.focus]).length) return null;
                st.shot = next;
                return true;
            }
            if (st.zone === 'actions') {
                const n = sbGameActions(list[st.focus]).length;
                if (dy < 0) { st.zone = 'strip'; return true; }
                if (!dx) return null;
                const next = st.action + dx;
                if (next >= n && !repeated && sbTileShotSlots(list[st.focus]).length) { st.zone = 'shots'; st.shot = 0; return true; }
                if (next < 0 || next >= n) return null;
                st.action = next;
                return true;
            }
            if (dy > 0) {
                if (!sbGameActions(list[st.focus]).length) return null;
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
            if (st.zone === 'shots') {
                const slot = sbTileShotSlots(tile)[st.shot];
                const shots = sidebarGameFacts(sbDetailsCache.get(tile.entry.key)).screenshots;
                if (!slot || !shots) return;
                feedback('nav');
                openShotViewer({ name: tile.entry.name, full: shots.full, index: slot.start, entry: tile.entry });
                return;
            }
            const action = st.zone === 'actions' ? sbGameActions(tile)[st.action] : sbGameActions(tile)[0];
            if (!action) return;
            if (action.id === 'resume') resumeRunningGame();
            else if (action.id === 'launcher') launchLauncher(action.launcherId);
            else launchRecentGame(tile.entry);
        },
        // △ = the full game list (the Games panel); □ = the focused game's details overlay.
        alt() { if (!moving()) { feedback('nav'); openGamesPanel(); } },
        square() {
            if (moving()) { reorder.drop(); redraw(); return; }
            const tile = selected();
            if (tile && tile.type === 'game' && tile.entry.kind) { feedback('nav'); gamesDetails.open(tile.entry); }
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
        hints() {
            if (moving()) return [[null, 'hint.move', '◀▶'], ['confirm', 'hint.drop'], ['back', 'sidebar.hintCancelMove']];
            const tile = selected();
            if (!tile || tile.type === 'all') return [['confirm', 'sidebar.hintOpen']];
            const all = ['menu', 'sidebar.allGames'];
            if (st.zone === 'shots') return [['confirm', 'sidebar.hintZoom'], all];
            if (st.zone === 'actions') return [['confirm', 'sidebar.hintSelect'], all];
            if (tile.type === 'resume') return [['confirm', 'sidebar.hintResume'], all];
            if (reorder && tile.type === 'game') return [['confirm', 'sidebar.hintLaunch'], ['alt', 'sidebar.hintDetails'], ['alt', 'sidebar.hintMoveHold'], all];
            return [['confirm', 'sidebar.hintLaunch'], ['alt', 'sidebar.hintDetails'], all];
        },
    };
}

export const sbGamesView = createSidebarStripView({
    titleKey: 'sidebar.games',
    labelKey: 'sidebar.recent',
    tiles: () => sidebarGameTiles(sbRecentGames, activeSessionInfo, gamesHiddenGames),
});

