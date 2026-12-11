// The game details view's "Performance overlay" row (MangoHud): the game's own choice — Default (the global setting, Settings → Games →
// Performance overlay) / On / Off; ✕ steps it. Only for the games that take launch options (path-based launches) — the key is the SAME
// (`gameOptionsKey`). Also the cover BADGE (`mangohudBadge`, put together by games-panel-badges.js) of every game that will run with the
// overlay: MangoHud's own icon from the machine (`get-mangohud-games` `badge`), our own drawing without it. Background:
// docs/dev/mangohud.md

import { TRI_STATE_MODES, nextTriState } from '../../shared/tri-state.js';
import { tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';
import { ignoreError, safeHtml } from '../util.js';
import { coverBadgeKeyTakesEnv, rerenderCoverBadges } from './games-panel-badges.js';

export let mangohudRow = null; // null = no row; { key, mode: 'default'|'on'|'off'|null (loading), defaultOn: boolean }
/** @param {typeof mangohudRow} v */
export function setMangohudRow(v) { mangohudRow = v; }
// The cover badge's data (`get-mangohud-games`): the global default + the per-game choices + the icon (`file://` URL or null).
export let mangohudBadgeData = { defaultOn: false, games: {}, src: null, tile: false };
/** The fallback badge (our own drawing) — when the machine has no MangoHud icon. */
const MANGOHUD_BADGE_SRC = 'assets/icons/mangohud-badge.svg';

/** The row's label: "Performance overlay: Default (on)". Pure (`t` = `tr`, overridable for tests). */
export function mangohudRowLabel(row, t = tr) {
    const head = t('games.detailsMangohud');
    if (!row || row.mode === null) return `${head}: …`;
    if (row.mode === 'default') {
        return `${head}: ${t('games.mangohudDefault', { state: t(row.defaultOn ? 'settings.valueOn' : 'settings.valueOff') })}`;
    }
    return `${head}: ${t(row.mode === 'on' ? 'settings.valueOn' : 'settings.valueOff')}`;
}

/** Called when the details view opens: loads the game's mode, then `rerender()`. */
export function loadMangohudRow(key, isCurrent, rerender) {
    mangohudRow = null;
    if (!key) return;
    mangohudRow = { key, mode: null, defaultOn: false };
    const row = mangohudRow;
    window.launcher.getMangohudGame(key).then((res) => {
        if (row !== mangohudRow || !isCurrent()) return;
        row.mode = res && res.ok && TRI_STATE_MODES.includes(res.mode) ? res.mode : 'default';
        row.defaultOn = !!(res && res.defaultOn);
        rerender();
    }).catch(ignoreError);
}

/** ✕ on the row: the next mode is saved. */
export function stepMangohudRow(rerender) {
    const row = mangohudRow;
    if (!row || row.mode === null) return;
    window.launcher.setMangohudGame(row.key, nextTriState(row.mode)).then((res) => {
        if (!res || !res.ok) { showStatus(tr('toast.mangohudFailed'), true); return; }
        row.mode = res.mode;
        row.defaultOn = !!res.defaultOn;
        showStatus(tr(`toast.mangohudGame.${res.mode}`));
        refreshMangohudGames().catch(ignoreError);
        rerender();
    }).catch(ignoreError);
}

/** The details view's MangoHud row (or none). */
export function mangohudDetailsActions(t = tr) {
    return mangohudRow ? [{ id: 'mangohud', label: mangohudRowLabel(mangohudRow, t) }] : [];
}

/** The cover badge of a game that will run with the overlay (its own choice, else the default — only a game that takes it), else ''. */
export function mangohudBadge(key) {
    const d = mangohudBadgeData;
    const own = key ? d.games[key] : undefined;
    const on = own === true || (own !== false && d.defaultOn && coverBadgeKeyTakesEnv(key));
    if (!key || !on) return '';
    if (d.src && d.tile) return safeHtml`<img class="cover-badge mh-badge mh-tile" src="${d.src}" alt="" aria-hidden="true">`;
    return d.src
        ? safeHtml`<img class="cover-badge mh-badge" src="${d.src}" alt="" aria-hidden="true">`
        : safeHtml`<img class="cover-badge" src="${MANGOHUD_BADGE_SRC}" alt="" aria-hidden="true">`;
}

/** Loads the badge data (startup, and after a per-game or global change), then redraws the covers. */
export async function refreshMangohudGames() {
    const res = await window.launcher.getMangohudGames().catch(() => null);
    if (!res || !res.ok) return;
    mangohudBadgeData = {
        defaultOn: !!res.defaultOn, games: res.games || {},
        src: typeof res.badge === 'string' && res.badge.startsWith('file://') ? res.badge : null,
        tile: res.badgeTile === true,
    };
    rerenderCoverBadges();
}

/** Tests: the badge's data. */
export function setMangohudBadgeData(d) { mangohudBadgeData = d; }
