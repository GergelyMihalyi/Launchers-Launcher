// The sidebar layout's game-collection views: every collection (`gameCollections`, games-panel-collections.js) is a menu row right after
// Games (sidebar-menu.js), and its view is a game strip like Favorites (`createSidebarStripView`, sidebar-games.js) — the collection's games
// (an individually hidden one left out) + "All games"; the header title is the collection's name. A game is put in / taken out in its
// details (□ → Collections). The views are built once per id and kept (their focus survives a redraw — `homeView.render()` only drops the
// grid views). Background: docs/dev/renderer/sidebar.md

import { createSidebarStripView, sidebarGameTiles } from './sidebar-games.js';
import { gameCollectionById } from '../games-panel/games-panel-collections.js';
import { gamesHiddenGames } from '../games-panel/games-panel-filter.js';
/** @typedef {import('./sidebar-views.js').SidebarView} SidebarView */

/** @type {Map<string, SidebarView>} */
const sbCollectionViews = new Map();

/** The strip of a collection: its games (hidden ones left out) + "All games". Pure (test/sidebar/sidebar-collections.test.js). */
export function sidebarCollectionTiles(collection, hidden = null) {
    return sidebarGameTiles(collection && Array.isArray(collection.games) ? collection.games : [], null, hidden);
}

/** @returns {SidebarView} */
export function sidebarCollectionView(id) {
    if (!sbCollectionViews.has(id)) {
        sbCollectionViews.set(id, createSidebarStripView({
            titleKey: null,
            title: () => (gameCollectionById(id) || { name: '' }).name,
            labelKey: 'sidebar.collectionLabel',
            tiles: () => sidebarCollectionTiles(gameCollectionById(id), gamesHiddenGames),
            emptyKey: 'sidebar.collectionEmpty',
        }));
    }
    return sbCollectionViews.get(id);
}

