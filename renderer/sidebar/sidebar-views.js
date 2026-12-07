// The sidebar layout's content views (index.html #sbView), one per menu section (sidebar-menu.js sidebarItems). A view:
//   titleKey | title  the header title (tr key, or ready text for a user-made section)
//   render()          HTML of the view (`focused` marks only while the menu is closed — `sbState.menuOpen`)
//   move(dx, dy, r)   a direction step: true = moved, false = blocked edge (◀ at the left edge → the menu opens), null = nothing happened
//   activate()        ✕ on the focused element;  alt() — △ (optional);  square() — □ (optional);  backdrop() — the image behind the view (optional)
//   squareHold()      held □ (optional — then a short □ fires on release); false = not handled
//   back()            a short ○ (optional): true = consumed, otherwise the menu opens;  locked() — true: L2/R2 + the global hints are off
//                     (the Favorites strip while a game is being moved — sidebar-favorites.js)
//   selected()        the selected strip tile (optional — the game strips; a details fetch redraws only if it is still selected)
//   hints()           [[action, tr key], …] of the hint row (sidebar-home.js), besides the global ones
// Games: sidebar-games.js (`sbGamesView`); Favorites: sidebar-favorites.js (`sbFavoritesView`); a game collection: sidebar-collections.js. Launchers
// (two groups: launchers + emulators), Multimedia and every user-made section: a launcher GRID (`sidebarGridView`) of the launchers whose
// `category` matches, each group closed by a "＋" tile (the add wizard with the group's category preset). On a launcher / emulator tile
// ✕ opens its popup (launch / its games / settings — card-menu.js 'actions'), on a media / user-section tile ✕ launches; □ = its
// settings everywhere (user decision 2026-12-03 — earlier △; △ is left only for the undo after a removal). Background: docs/dev/renderer/sidebar.md

import { sidebarCollectionView } from './sidebar-collections.js';
import { sbFavoritesView } from './sidebar-favorites.js';
import { sbGamesView } from './sidebar-games.js';
import { SB_ICONS, openSidebarMenu, sbState } from './sidebar-menu.js';
import { renderSidebarHints, renderSidebarView } from './sidebar-render.js';
import { BTN, edge, edgeHold, edgeRepeat } from '../controller/controller-edge.js';
import { feedback } from '../feedback.js';
import { launchLauncher } from '../gamepad.js';
import { isGameCollectionId } from '../games-panel/games-panel-collections.js';
import { EMULATOR_SOURCE_BY_ID, launcherGameCounts } from '../games-panel/games-panel-sources.js';
import { openCardMenu } from '../home/card-menu.js';
import { launcherUndoPending, undoLauncherRemoval } from '../home/launcher-remove-undo.js';
import { tr } from '../i18n/i18n.js';
import { openLauncherAddFor } from '../settings/settings-launcher-row-menu.js';
import { buttonStates, customSections, launchers } from '../state.js';
import { $, FALLBACK_ICON, ignoreError, rawHtml, safeHtml } from '../util.js';

/** @typedef {{ titleKey: string|null, title?: string|null, render: () => string, move: (dx: number, dy: number, repeated?: boolean) => boolean|null,
 *   activate: () => void, alt?: () => void, square?: () => void, squareHold?: () => boolean, back?: () => boolean, locked?: () => boolean,
 *   backdrop?: () => string|null, selected?: () => any, hints: () => string[][] }} SidebarView */

export const SB_GRID_COLS = 5;
export const sbGridFocus = {}; // view id → { line, col } — every grid keeps its own place
// The game counts of the cards' subtitle (the design's "128 games"): launcher id → count (games-panel-sources.js `launcherGameCounts`),
// from the main side's TTL-cached list queries — fetched when a grid shows, at most once a minute.
let sbGameCounts = {};
let sbCountsAt = 0;
const SB_COUNTS_TTL_MS = 60000;

/** @param {boolean} [force] past the once-a-minute throttle (`homeView.refreshGameCounts`) */
export function refreshSidebarGameCounts(force = false) {
    if (!force && Date.now() - sbCountsAt < SB_COUNTS_TTL_MS) return;
    sbCountsAt = Date.now();
    const items = (p) => p.then((r) => (r && r.ok && Array.isArray(r.items) ? r.items : [])).catch(() => []);
    const emuIds = launchers.map((l) => l.id).filter((id) => EMULATOR_SOURCE_BY_ID[id]);
    Promise.all([
        items(window.launcher.listGames()),
        items(window.launcher.listRetroarchSystems()),
        Promise.all(emuIds.map((id) => items(window.launcher.listEmulatorGames({ source: id })).then((l) => [id, l.length]))),
        items(window.launcher.listCustomGames()),
    ]).then(([games, retroSystems, emu, custom]) => {
        sbGameCounts = launcherGameCounts({ games, retroSystems, emulators: Object.fromEntries(emu), custom });
        if (sidebarGridGroups(sbState.section).length) renderSidebarView();
    }).catch(ignoreError);
}

// --- Launcher grids ---

// The groups of a grid view: `{ category, label, popup }` — `popup: true` = ✕ opens the launcher popup (launchers / emulators),
// otherwise ✕ launches (media players, user-made sections).
function sidebarGridGroups(viewId) {
    if (viewId === 'launchers') {
        return [
            { category: 'launcher', label: tr('sidebar.groupLaunchers'), popup: true },
            { category: 'emulator', label: tr('sidebar.groupEmulators'), popup: true },
        ];
    }
    if (viewId === 'media') return [{ category: 'media', label: tr('sidebar.mediaSection'), popup: false }];
    const sec = customSections.find((x) => x.id === viewId);
    return sec ? [{ category: sec.id, label: null, popup: false }] : [];
}

// The grid as LINES (rows of ≤ SB_GRID_COLS tiles), every group closed by its "＋" tile. Pure on (groups, launchers) — tested.
// Tile: `{ type: 'launcher', launcher, group }` | `{ type: 'add', group }`.
export function sidebarGridLines(groups, list, cols = SB_GRID_COLS) {
    const lines = [];
    groups.forEach((group, gi) => {
        const tiles = [
            ...list.filter((l) => l.category === group.category).map((launcher) => ({ type: 'launcher', launcher, group })),
            { type: 'add', group },
        ];
        for (let i = 0; i < tiles.length; i += cols) lines.push({ group: gi, first: i === 0, tiles: tiles.slice(i, i + cols) });
    });
    return lines;
}

/**
 * One grid step on the lines: `{ line, col }` → the new position, or `false` (◀ off the left edge) / `null` (nothing that way). ▲▼ keep
 * the column where the target line is long enough, else its last tile. Pure — tested.
 * @returns {{ line: number, col: number } | false | null}
 */
export function sidebarGridStep(lines, pos, dx, dy) {
    if (!lines.length) return dx < 0 ? false : null;
    const line = Math.min(pos.line, lines.length - 1);
    const col = Math.min(pos.col, lines[line].tiles.length - 1);
    if (dx) {
        const next = col + dx;
        if (next < 0) return false;
        if (next >= lines[line].tiles.length) return null;
        return { line, col: next };
    }
    const target = line + dy;
    if (!dy || target < 0 || target >= lines.length) return null;
    return { line: target, col: Math.min(col, lines[target].tiles.length - 1) };
}

function sidebarTileHtml(tile, focused) {
    const cls = focused ? ' focused' : '';
    if (tile.type === 'add') {
        const label = tr(tile.group.category === 'emulator' ? 'sidebar.addEmulator'
            : tile.group.category === 'launcher' ? 'sidebar.addLauncher' : 'sidebar.addProgram');
        return safeHtml`<div class="sb-card sb-card-add${cls}" aria-label="${label}">${rawHtml(SB_ICONS.add)}<span>${label}</span></div>`;
    }
    const l = tile.launcher;
    const accent = /^#[0-9a-f]{6}$/i.test(l.accent || '') ? l.accent : '#3a3f4a';
    const count = sbGameCounts[l.id];
    const sub = l.running ? tr('card.running') : (count > 0 ? tr('sidebar.gameCount', { n: count }) : (l.hint || ''));
    const icon = l.icon
        ? safeHtml`<img src="${l.icon}" alt="" aria-hidden="true" data-icon-fallback>`
        : safeHtml`<span class="sb-card-initial">${(l.name || '?').slice(0, 2)}</span>`;
    return safeHtml`<div class="sb-card${cls}${l.running ? ' running' : ''}" aria-label="${l.name}" style="--sb-card-accent: ${accent}">`
        + safeHtml`<div class="sb-card-icon">${rawHtml(icon)}</div>`
        + safeHtml`<div><div class="sb-card-name">${l.name}</div><div class="sb-card-sub">${sub}</div></div></div>`;
}

// Where the launcher popup (the shared #cardMenuOverlay) goes: next to the focused card, like the design — right of it, or left when it
// does not fit; vertically from the card's top, kept on screen. Pure: rects in px, `rem` in px → `{ x, y }` of the panel's top-left.
export function sidebarPopupPosition(card, viewport, rem) {
    const w = 32.5 * rem; // the panel width (styles/sidebar/04-sidebar-grids.css)
    const gap = 1.5 * rem;
    const margin = 2 * rem;
    const right = card.right + gap;
    const x = right + w <= viewport.width - margin ? right : Math.max(margin, card.left - gap - w);
    const y = Math.max(margin, Math.min(card.top + 3 * rem, viewport.height - 26 * rem));
    return { x: Math.round(x), y: Math.round(y) };
}

// Opens the launcher popup anchored next to the focused card (`page`: 'actions' or the settings page).
export function openAnchoredCardMenu(launcherId, page) {
    const card = document.querySelector('#sbView .sb-card.focused');
    const ov = $('cardMenuOverlay');
    if (card && ov) {
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        const pos = sidebarPopupPosition(card.getBoundingClientRect(), { width: innerWidth, height: innerHeight }, rem);
        ov.style.setProperty('--pop-x', `${pos.x}px`);
        ov.style.setProperty('--pop-y', `${pos.y}px`);
        ov.classList.add('anchored');
    }
    openCardMenu(launcherId, page);
}

/** @returns {SidebarView} */
function sidebarGridView(viewId) {
    const lines = () => sidebarGridLines(sidebarGridGroups(viewId), launchers);
    const pos = () => {
        const ls = lines();
        const p = sbGridFocus[viewId] || { line: 0, col: 0 };
        const line = Math.max(0, Math.min(p.line, ls.length - 1));
        const col = ls.length ? Math.max(0, Math.min(p.col, ls[line].tiles.length - 1)) : 0;
        return { line, col };
    };
    const focusedTile = () => {
        const ls = lines();
        const p = pos();
        return ls.length ? ls[p.line].tiles[p.col] : null;
    };
    const sec = customSections.find((x) => x.id === viewId);
    return {
        titleKey: sec ? null : `sidebar.${viewId}`,
        title: sec ? sec.name : null, // homeView.render() rebuilds the cached view after a rename
        render() {
            refreshSidebarGameCounts();
            const ls = lines();
            const p = pos();
            const groups = sidebarGridGroups(viewId);
            let html = '';
            let open = false;
            ls.forEach((line, li) => {
                if (line.first) {
                    if (open) html += '</div>';
                    const label = groups[line.group].label;
                    if (label) html += safeHtml`<div class="sb-section-label">${label}</div>`;
                    html += '<div class="sb-grid">';
                    open = true;
                }
                html += line.tiles.map((t, ci) => sidebarTileHtml(t, !sbState.menuOpen && li === p.line && ci === p.col)).join('');
            });
            if (open) html += '</div>';
            return html;
        },
        move(dx, dy) {
            const next = sidebarGridStep(lines(), pos(), dx, dy);
            if (next === false) return false;
            if (!next) return null;
            sbGridFocus[viewId] = next;
            return true;
        },
        activate() {
            const t = focusedTile();
            if (!t) return;
            if (t.type === 'add') { feedback('nav'); openLauncherAddFor(t.group.category); return; }
            if (t.group.popup) { feedback('nav'); openAnchoredCardMenu(t.launcher.id, 'actions'); return; }
            launchLauncher(t.launcher.id);
        },
        square() {
            const t = focusedTile();
            if (t && t.type === 'launcher') { feedback('nav'); openAnchoredCardMenu(t.launcher.id); }
        },
        hints() {
            const t = focusedTile();
            if (!t) return [];
            if (t.type === 'add') return [['confirm', 'sidebar.hintAdd']];
            return [['confirm', t.group.popup ? 'sidebar.hintSelect' : 'sidebar.hintLaunch'], ['alt', 'sidebar.hintSettings']];
        },
    };
}

// The view of a section id: a game strip (favorites / recently played), or a launcher grid (built-in or user-made section). The grid views
// are built once per id and cached — `handleSidebarContentInput` asks for the view on every gamepad frame; `homeView.render()` (a sections /
// launchers / language change) drops them (`forgetSidebarGridViews`).
/** @type {Map<string, SidebarView>} */
const sbGridViews = new Map();
/** @returns {SidebarView} */
export function sidebarViewFor(id) {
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
// game card, sidebar-games.js) → dropped, the card shows the name again.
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
    if (view.squareHold) edgeHold(buttonStates, 'square', gp.buttons[BTN.square]?.pressed, square, () => view.squareHold());
    else edge(buttonStates, 'square', gp.buttons[BTN.square]?.pressed, square);
}

