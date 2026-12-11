// Favorite pinning of the Games panel (△): the key set of the `favoriteGames` config key, the rows of the `★ FAVORITE` filter, the badge,
// pin/unpin and refreshing the open panel after a cover download. The `gamesPanelFavorites` state lives in games-panel.js.

import { retroarchEntryKey } from '../../shared/game-key.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { homeView, launchers } from '../state.js';
import { showStatus } from '../toast.js';
import { ignoreError } from '../util.js';
import { renderGamesPanel, renderGamesPanelHint } from './games-panel-render.js';
import { systemGamesView } from './games-panel-search.js';
import {
    EMULATOR_SOURCE_BY_ID, EMULATOR_SOURCE_BY_TYPE, GAME_SOURCE_BY_ID, SOURCE_FILTER_LABELS, emulatorRowKey, gameRowKey,
} from './games-panel-sources.js';
import { gamesPanel, gamesPanelFavorites, gamesPanelFocusIndex, gamesPanelSource, gamesPanelSystem, gamesPanelVisibleRows, setGamesPanelFavorites, setGamesPanelSource } from './games-panel.js';

export function favoriteKeySet() {
    return new Set(gamesPanelFavorites.map((f) => f.key));
}

// The favoriteGames entry from a games-grid row (type 'game').

function favoriteEntryFromGameRow(row) {
    const { kind, params } = GAME_SOURCE_BY_ID[row.source].launch(row);
    return { key: gameRowKey(row), name: row.name, cover: row.cover || null, kind, params };
}

// The rows of the 'fav' filter: the stored favorites as game cells (`sourceLabel` for the badge) — a game collection's chip passes its own
// list (games-panel-collections.js, the same entry shape).

export function favoriteRows(list = gamesPanelFavorites) {
    return list.map((f) => ({
        type: 'favorite', key: f.key, name: f.name, cover: f.cover || null,
        kind: f.kind, params: f.params || {}, sourceLabel: favoriteBadgeLabel(f),
    }));
}

export function favoriteBadgeLabel(fav) {
    if (fav.kind === 'retroarch') return SOURCE_FILTER_LABELS.retro;
    if (fav.kind === 'steam') return 'STEAM';
    if (fav.kind === 'lutris') return 'LUTRIS';
    if (fav.kind === 'heroic') return GAME_SOURCE_BY_ID[fav.params && fav.params.runner]?.label || 'HEROIC';
    if (fav.kind === 'custom') {
        const l = launchers.find((x) => x.id === (fav.params && fav.params.launcherId));
        return l ? String(l.name).toUpperCase() : 'OTHER';
    }
    return EMULATOR_SOURCE_BY_ID[fav.kind]?.label || '★';
}

// The recent/favorite-shaped entry of the focused item (root grid/list OR RetroArch system ROM list) — `{ key, name, cover, kind, params }` —
// or `null` (e.g. a RetroArch system row). The shared source of pinning (△) AND the details view (hold ✕, games-panel-details.js). A
// collapsed RetroArch title also carries its `variants` (the details view's "Versions" row; main stores only the fields above).
export function focusedGameEntry() {
    if (gamesPanelSystem) {
        const g = systemGamesView()[gamesPanelFocusIndex];
        if (!g) return null;
        return {
            key: retroarchEntryKey(gamesPanelSystem, g.label), name: g.label, cover: g.cover || null, kind: 'retroarch',
            params: { system: gamesPanelSystem, path: g.path }, variants: g.variants || null,
        };
    }
    const row = gamesPanelVisibleRows[gamesPanelFocusIndex];
    if (!row) return null;
    if (row.type === 'favorite') {
        return { key: row.key, name: row.name, cover: row.cover || null, kind: row.kind, params: row.params || {} };
    }
    if (row.type === 'game') return gameRowKey(row) ? favoriteEntryFromGameRow(row) : null;
    if (row.type === 'unified') {
        return {
            key: row.favKey, name: row.name, cover: row.cover || null, kind: row.launch.kind, params: row.launch.params,
            variants: row.variants || null,
        };
    }
    if (EMULATOR_SOURCE_BY_TYPE[row.type]) {
        const src = EMULATOR_SOURCE_BY_TYPE[row.type];
        const { kind, params } = src.launch(row);
        return { key: emulatorRowKey(src, row), name: row.name, cover: row.cover || null, kind, params };
    }
    return null;
}

// The favorites outside the open Games panel too (the sidebar's Favorites view; the details view's "pinned" mark when opened from the home
// screen): refetched into `gamesPanelFavorites`. A Promise of the list.
export function loadFavoriteGames() {
    return window.launcher.getFavoriteGames().then((favs) => {
        setGamesPanelFavorites(Array.isArray(favs) ? favs : []);
        return gamesPanelFavorites;
    });
}

// Pins/unpins an entry (the `favoriteGames` config key) + refreshes the open panel and the home screen (homeView.onFavoritesChanged — the
// sidebar's Favorites view). A Promise — the details view redraws its own "Pin" row at the end.
export function toggleFavoriteEntry(entry) {
    if (!entry || !entry.key) return Promise.resolve(null);
    return window.launcher.toggleFavoriteGame(entry).then((res) => {
        if (!res) return res;
        setGamesPanelFavorites(Array.isArray(res.list) ? res.list : []);
        homeView.onFavoritesChanged();
        feedback('nav');
        showStatus(res.favorited ? tr('games.pinned') : tr('games.unpinned'));
        if (!gamesPanel.isOpen()) return res;
        // If we unpinned the last favorite in the 'fav' filter → back to 'all'.
        if (gamesPanelSource === 'fav' && !gamesPanelFavorites.length) setGamesPanelSource('all');
        renderGamesPanelHint();
        renderGamesPanel();
        return res;
    });
}

// Pin/unpin of the focused row (held □).
export function toggleFavoriteFocused() {
    toggleFavoriteEntry(focusedGameEntry()).catch(ignoreError);
}

// The same "running-changed" nudge, only for the cover download of the favorite RetroArch games — if the Games panel is open, it refetches
// the favorite list so the cover shows up WITHOUT reopening the panel as soon as the background download finished.

export function refreshGamesPanelFavoritesIfOpen() {
    if (!gamesPanel.isOpen()) return;
    window.launcher.getFavoriteGames().then((favs) => {
        if (!gamesPanel.isOpen()) return;
        setGamesPanelFavorites(Array.isArray(favs) ? favs : []);
        renderGamesPanel();
    }).catch(ignoreError);
}
