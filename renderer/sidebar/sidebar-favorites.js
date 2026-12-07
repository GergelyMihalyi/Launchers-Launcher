// The sidebar's FAVORITES strip (the TOP menu row): the pinned games (`gamesPanelFavorites`, the `favoriteGames` key — the Games panel's /
// the details' pins) on the shared strip factory (sidebar-games.js `createSidebarStripView`) + their MANUAL ORDER: □ held on a game picks
// it up, ◀▶ moves it (past the individually hidden games, which keep their slot), ✕ / □ puts it down and saves it (`set-favorite-order`),
// ○ cancels (back where it was). While moving, the strip shows a draft key order laid over the stored list — a refresh meanwhile (a
// running / cover push) does not undo the move.
// Background: docs/dev/renderer/sidebar.md#favorites-order

import { createSidebarStripView, sidebarFavoriteTiles } from './sidebar-games.js';
import { feedback } from '../feedback.js';
import { loadFavoriteGames } from '../games-panel/games-panel-favorites.js';
import { gamesHiddenGames } from '../games-panel/games-panel-filter.js';
import { gamesPanelFavorites, setGamesPanelFavorites } from '../games-panel/games-panel.js';
import { tr } from '../i18n/i18n.js';
import { homeView } from '../state.js';
import { showStatus } from '../toast.js';
import { ignoreError } from '../util.js';

/** The move in progress: the picked-up game's key, the draft order (every favorite's key, the hidden ones too) and the order at pick-up.
 * @type {{ key: string, keys: string[], original: string[] } | null} */
let sbFavMove = null;

// `list` in the order of `keys`: an entry the keys do not name stays in FRONT (a pin that arrived meanwhile is the newest), an unknown /
// repeated key is ignored — the main side's rule too (lib/recent/favorite-games.js `orderFavoritesByKeys`). No keys → the list. Pure.
export function applyFavoriteOrder(list, keys) {
    if (!keys) return list;
    const byKey = new Map(list.map((e) => [e.key, e]));
    const named = [];
    const seen = new Set();
    for (const k of keys) {
        if (!byKey.has(k) || seen.has(k)) continue;
        seen.add(k);
        named.push(byKey.get(k));
    }
    return [...list.filter((e) => !seen.has(e.key)), ...named];
}

// One move step of `key` in the draft: swapped with the nearest neighbor in direction `dir` that is NOT hidden (a hidden game keeps its
// slot). The new key list, or null at the strip's edge / for an unknown key. Pure.
export function stepFavoriteOrder(keys, key, dir, hidden = null) {
    const i = keys.indexOf(key);
    if (i < 0 || !dir) return null;
    let j = i + dir;
    while (j >= 0 && j < keys.length && hidden && hidden.has(keys[j])) j += dir;
    if (j < 0 || j >= keys.length) return null;
    const out = keys.slice();
    [out[i], out[j]] = [out[j], out[i]];
    return out;
}

// Puts the picked-up game down: the stored order is updated right away (no flash back to the old order), then saved. A failed save →
// the stored (old) order back + an error toast.
function dropFavoriteMove() {
    const move = sbFavMove;
    sbFavMove = null;
    if (!move) return;
    feedback('nav');
    if (move.keys.every((k, i) => k === move.original[i])) return;
    setGamesPanelFavorites(applyFavoriteOrder(gamesPanelFavorites, move.keys));
    const failed = (list) => {
        showStatus(tr('toast.favoriteOrderFailed'), true);
        if (list) { setGamesPanelFavorites(list); homeView.onFavoritesChanged(); return; }
        loadFavoriteGames().then(() => homeView.onFavoritesChanged()).catch(ignoreError);
    };
    window.launcher.setFavoriteOrder(move.keys).then((res) => {
        if (!res || !res.ok) failed(res && Array.isArray(res.list) ? res.list : null);
    }).catch(() => failed(null));
}

const sbFavoritesReorder = {
    // The key being moved — a game unpinned meanwhile ends the move.
    moving() {
        if (sbFavMove && !gamesPanelFavorites.some((f) => f.key === sbFavMove.key)) sbFavMove = null;
        return sbFavMove ? sbFavMove.key : null;
    },
    grab(entry) {
        const keys = gamesPanelFavorites.map((f) => f.key);
        if (!entry || !keys.includes(entry.key)) return;
        sbFavMove = { key: entry.key, keys, original: keys.slice() };
        feedback('nav');
    },
    step(dx) {
        const next = sbFavMove ? stepFavoriteOrder(sbFavMove.keys, sbFavMove.key, dx, gamesHiddenGames) : null;
        if (!next) return false;
        sbFavMove.keys = next;
        return true;
    },
    drop: dropFavoriteMove,
    cancel() {
        sbFavMove = null;
        feedback('back');
    },
};

export const sbFavoritesView = createSidebarStripView({
    titleKey: 'sidebar.favorites',
    labelKey: 'sidebar.favoritesLabel',
    tiles: () => sidebarFavoriteTiles(applyFavoriteOrder(gamesPanelFavorites, sbFavMove && sbFavMove.keys), gamesHiddenGames),
    emptyKey: 'sidebar.favoritesEmpty',
    reorder: sbFavoritesReorder,
});

