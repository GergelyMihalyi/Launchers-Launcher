// @ts-check
'use strict';

// IPC of the user's game collections (lib/games/game-collections.js): `get-game-collections`, `save-game-collection` (create / rename;
// a create may bring its first game), `remove-game-collection`, `toggle-game-in-collection` (`{ id, entry }`), and the
// `game-collections-changed` push after every successful change (the sidebar menu + views, the Games panel chips redraw from it). Every
// list that goes out has its covers filled like the favorites' (resolved from disk + the manual override; a missing one is downloaded in
// the background, its `running-changed` push makes the renderer ask again).

const { createGameCollections } = require('../games/game-collections.js');
const { applyCoverOverridesToEntries } = require('../launchers/shared/cover-override.js');
const { requireDeps } = require('./require-deps.js');

/**
 * @param {Object} deps
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} deps.config
 * @param {import('../types.js').Logger} deps.log
 * @param {(channel: string, data?: any) => void} deps.sendToRenderer
 * @param {{ withResolvedAllCovers: (list: any[]) => any[], ensureAllFavoriteCovers: (list: any[]) => void }} deps.recentCovers
 */
function createGameCollectionsHandlers(deps) {
    const { config, log, sendToRenderer, recentCovers } = deps;
    requireDeps(deps, ['config', 'log', 'sendToRenderer', 'recentCovers'], 'createGameCollectionsHandlers');
    const store = createGameCollections({ config, log });

    function withCovers(list) {
        const out = list.map((c) => ({ ...c, games: applyCoverOverridesToEntries(recentCovers.withResolvedAllCovers(c.games)) }));
        recentCovers.ensureAllFavoriteCovers(out.flatMap((c) => c.games));
        return out;
    }

    // The answer with its covers filled; a successful change is pushed too.
    function answer(res, what) {
        const collections = withCovers(res.collections);
        if (res.ok) sendToRenderer('game-collections-changed', collections);
        else log(`${what} rejected: ${res.error}`);
        return { ...res, collections };
    }

    return {
        getGameCollections: () => withCovers(store.read()),
        saveGameCollection: (payload) => answer(store.save(payload), 'save-game-collection'),
        removeGameCollection: (id) => answer(store.remove(id), 'remove-game-collection'),
        toggleGameInCollection: (payload) => answer(store.toggleGame(payload), 'toggle-game-in-collection'),
    };
}

/**
 * @param {Parameters<typeof createGameCollectionsHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerGameCollectionsIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerGameCollectionsIpc');
    const h = createGameCollectionsHandlers(deps);
    ipcMain.handle('get-game-collections', () => h.getGameCollections());
    ipcMain.handle('save-game-collection', (event, payload) => h.saveGameCollection(payload));
    ipcMain.handle('remove-game-collection', (event, id) => h.removeGameCollection(id));
    ipcMain.handle('toggle-game-in-collection', (event, payload) => h.toggleGameInCollection(payload));
    return h;
}

module.exports = { createGameCollectionsHandlers, registerGameCollectionsIpc };
