// The sidebar's game strips' HTML (`createSidebarStripView`, sidebar-games.js, draws with it): a strip tile (`sbTileHtml` — the selected
// game as a landscape card with its hero / title art), the selected game's info block under the strip (`sbGameInfoHtml`: name, source ·
// genres · year · developer, description, the buttons, playtime + last played, achievements, the screenshot thumbnails — its pieces are
// the game page's too, sidebar-game-page.js) and the buttons it offers (`sbGameActions`). The entry → launcher mapping `gameLauncherIdOf`
// is pure (test/sidebar/sidebar-strip-html.test.js).
// Background: docs/dev/renderer/sidebar.md

import { formatDate, formatDuration } from '../format.js';
import { sbDetailsFor, sidebarGameFacts, sidebarLastPlayed } from './sidebar-game-details.js';
import { sbState } from './sidebar-menu.js';
import { gameCoverBadges } from '../games-panel/games-panel-badges.js';
import { gameOptionsKey } from '../games-panel/games-panel-game-features.js';
import { tr } from '../i18n/i18n.js';
import { launchers } from '../state.js';
import { fileUrl, rawHtml, safeHtml } from '../util.js';

const SIDEBAR_GAMES_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="9" rx="1.5"/><rect x="3" y="15" width="7" height="6" rx="1.5"/><rect x="14" y="15" width="7" height="6" rx="1.5"/></svg>`;
const SIDEBAR_PLAY_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>';

// The launcher a "recently played" entry belongs to (the "<launcher> open" button): `custom` → its `launcherId`, every other kind IS
// the launcher id (steam / heroic / lutris / retroarch / the registry emulators). Pure.
export function gameLauncherIdOf(entry) {
    if (!entry) return null;
    if (entry.kind === 'custom') return (entry.params && entry.params.launcherId) || null;
    return entry.kind || null;
}

// The buttons under the selected game's details.
/** @returns {Array<{ id: string, label: string, primary?: boolean, launcherId?: string }>} */
export function sbGameActions(tile) {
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
export function sbTileHtml(tile, selected, focused, moving = false) {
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

// "Game strip at the bottom": the selected tile with the game's name ABOVE it, off the art (user request 2026-12-10) — the tile's own
// `aria-label` already says the name. "All games" has its label inside.
export function sbCaptionedTileHtml(tile, tileHtml) {
    if (!tile || tile.type === 'all') return tileHtml;
    const name = tile.type === 'resume' ? tile.name : tile.entry.name;
    return safeHtml`<div class="sb-tile-slot"><div class="sb-tile-caption" aria-hidden="true">${name}</div>${rawHtml(tileHtml)}</div>`;
}

// The pieces of the selected game's info (the classic layout's block under the strip — `sbGameInfoHtml` —, and the game page,
// sidebar-game-page.js): `st` = the view's focus state ({ zone, action, shot }, sidebar-game-actions.js); `focused` only while the menu is closed.

// The design's "genre · year" line: the launcher, the (first two) genres, the year, the developer — whatever is known.
export function sbGameSubline(tile, facts) {
    const lid = tile.type === 'game' ? gameLauncherIdOf(tile.entry) : tile.launcherId;
    const l = lid ? launchers.find((x) => x.id === lid) : null;
    return [l ? l.name : null, ...facts.genres.slice(0, 2), facts.year ? String(facts.year) : null, facts.developer || null,
        tile.type === 'resume' ? tr('sidebar.running') : null].filter(Boolean).join(' · ');
}

// The buttons ("Launch game", "<launcher> open" / "Back to it").
export function sbGameActionsHtml(tile, st) {
    return sbGameActions(tile).map((a, i) => {
        const focused = !sbState.menuOpen && st.zone === 'actions' && i === st.action ? ' focused' : '';
        if (a.primary) return safeHtml`<div class="sb-btn sb-btn-primary${focused}">${rawHtml(SIDEBAR_PLAY_ICON)}${a.label}</div>`;
        return safeHtml`<div class="sb-btn${focused}"><span class="sb-btn-tag">${tr('sidebar.launcherTag')}</span>${a.label}</div>`;
    }).join('');
}

// The stats card: playtime + last played, the achievement progress, the screenshot thumbnails (+N) — '' when nothing is known.
export function sbGameStatsHtml(tile, facts, st) {
    const entry = tile.type === 'game' ? tile.entry : null;
    const stats = [];
    if (facts.playtimeMs > 0) stats.push([tr('sidebar.playtime'), formatDuration(facts.playtimeMs)]);
    const last = sidebarLastPlayed(facts.lastMs || (entry && entry.lastLaunchedAt && !entry.timeEstimated ? Date.parse(entry.lastLaunchedAt) : 0));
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
    return rows.length ? safeHtml`<div class="sb-game-stats">${rawHtml(rows.join(''))}</div>` : '';
}

// The classic layout's block under the strip: name, subtitle, description, the buttons, the stats card.
export function sbGameInfoHtml(tile, st) {
    if (!tile || tile.type === 'all') return '';
    const facts = sidebarGameFacts(tile.type === 'game' ? sbDetailsFor(tile.entry) : null);
    const sub = sbGameSubline(tile, facts);
    const name = tile.type === 'game' ? tile.entry.name : tile.name;
    return safeHtml`<div class="sb-game-info"><div class="sb-game-main"><h1 class="sb-game-title">${name}</h1>`
        + (sub ? safeHtml`<div class="sb-game-sub">${sub}</div>` : '')
        + (facts.description ? safeHtml`<p class="sb-game-desc">${facts.description}</p>` : '')
        + safeHtml`<div class="sb-game-actions">${rawHtml(sbGameActionsHtml(tile, st))}</div></div>${rawHtml(sbGameStatsHtml(tile, facts, st))}</div>`;
}
