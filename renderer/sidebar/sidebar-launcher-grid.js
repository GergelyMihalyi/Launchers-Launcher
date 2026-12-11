// The sidebar's launcher GRIDS (sidebar-views.js `sidebarViewFor` builds one per section): Launchers (two groups: launchers + emulators),
// Multimedia and every user-made section — the launchers whose `category` matches, each group closed by a "＋" tile (the add wizard with
// the group's category preset), the tiles' "N games" subtitle. On a launcher / emulator tile ✕ opens its popup (launch / its games /
// settings — card-menu.js 'actions', anchored next to the tile), on a media / user-section tile ✕ launches; □ = its settings everywhere
// (user decision 2026-12-03; △ is only the undo after a removal). Background: docs/dev/renderer/sidebar.md

import { SB_ICONS, sbState } from './sidebar-menu.js';
import { renderSidebarView } from './sidebar-render.js';
import { feedback } from '../feedback.js';
import { EMULATOR_SOURCE_BY_ID, launcherGameCounts } from '../games-panel/games-panel-sources.js';
import { openCardMenu } from '../home/card-menu.js';
import { tr } from '../i18n/i18n.js';
import { launchLauncher } from '../launching.js';
import { openLauncherAddFor } from '../settings/launchers/settings-launcher-row-menu.js';
import { customSections, launchers } from '../state.js';
import { $, ignoreError, rawHtml, safeHtml } from '../util.js';

/** @typedef {import('./sidebar-views.js').SidebarView} SidebarView */

export const SB_GRID_COLS = 5;
export const sbGridFocus = {}; // view id → { line, col } — every grid keeps its own place
// The game counts of the cards' subtitle (the design's "128 games"): launcher id → count (games-panel-sources.js `launcherGameCounts`),
// from the main side's TTL-cached list queries — fetched when a grid shows, at most once a minute.
let sbGameCounts = {};
let sbCountsAt = -Infinity;
const SB_COUNTS_TTL_MS = 60000;

/** @param {boolean} [force] past the once-a-minute throttle (`homeView.refreshGameCounts`) */
export function refreshSidebarGameCounts(force = false) {
    if (!force && performance.now() - sbCountsAt < SB_COUNTS_TTL_MS) return;
    sbCountsAt = performance.now();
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
    // a launcher whose program is gone (lib/launcher-list/launcher-install-state.js): "Not installed" + a faded icon (user decision 2026-12-08)
    const sub = l.running ? tr('card.running') : l.missing ? tr('card.notInstalled')
        : (count > 0 ? tr('sidebar.gameCount', { n: count }) : (l.hint || ''));
    const icon = l.icon
        ? safeHtml`<img src="${l.icon}" alt="" aria-hidden="true" data-icon-fallback>`
        : safeHtml`<span class="sb-card-initial">${(l.name || '?').slice(0, 2)}</span>`;
    const state = l.running ? ' running' : l.missing ? ' missing' : '';
    const label = l.missing && !l.running ? `${l.name} — ${tr('card.notInstalled')}` : l.name;
    return safeHtml`<div class="sb-card${cls}${state}" aria-label="${label}" style="--sb-card-accent: ${accent}">`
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
export function sidebarGridView(viewId) {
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
            const focusPos = pos();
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
                html += line.tiles.map((t, ci) => sidebarTileHtml(t, !sbState.menuOpen && li === focusPos.line && ci === focusPos.col)).join('');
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
            // a missing launcher's ✕ opens its menu everywhere (the fix rows are there), not only in the launcher / emulator groups
            if (t.group.popup || t.launcher.missing) { feedback('nav'); openAnchoredCardMenu(t.launcher.id, 'actions'); return; }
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
            const popup = t.group.popup || t.launcher.missing;
            return [['confirm', popup ? 'sidebar.hintSelect' : 'sidebar.hintLaunch'], ['alt', 'sidebar.hintSettings']];
        },
    };
}
