// @ts-check
'use strict';

// IPC of the game details view and the Games panel filter: `get-game-details` (+ the screenshots the launcher / emulator saved itself),
// `get-game-facets` (the filter's data: the details' facts of every game in bulk, caches only), the manual cover / background
// (`list-cover-images` + `set-cover-override` from the picker, `set-art-from-screenshot` from the screenshot viewer,
// `clear-cover-override` / `clear-hero-override`), and `refreshGameMetadata` for main (after the startup warmup). The services behind
// them: lib/games/game-info-service.js. Background: docs/dev/games-panel.md

const { createGameInfoService } = require('../games/game-info-service.js');
const {
    listCoverImages, installCoverOverride, installScreenshotOverride, removeCoverOverride, coverOverrideRoot, heroOverrideRoot,
} = require('../launchers/shared/cover-override.js');
const { requireDeps } = require('./require-deps.js');
const { str, oneOf, plainObject, primitiveMap, PATH_MAX } = require('../validate.js');

/**
 * @param {Parameters<typeof createGameInfoService>[0] & { sendToRenderer?: (channel: string, payload?: any) => void }} deps
 *   `sendToRenderer`: the guarded push (`game-facets-changed` after the background metadata refresh)
 */
function createGameDetailsHandlers(deps) {
    const { log, sendToRenderer = () => {} } = deps;
    requireDeps(deps, ['config', 'log', 'emulatorSources', 'loadGames', 'defaultSteamRoot', 'heroicConfigRoot'], 'createGameDetailsHandlers');
    const info = createGameInfoService(deps);

    async function getGameDetails(entry) {
        try {
            return { ok: true, ...(await info.details.getGameDetails(entry)) };
        } catch (err) {
            log(`Game details error: ${err.message}`);
            return { ok: false };
        }
    }

    async function getGameFacets() {
        try {
            return { ok: true, ...(await info.facets.build()) };
        } catch (err) {
            log(`Game facets error: ${err.message}`);
            return { ok: false, keys: {}, retro: {} };
        }
    }

    // Manual cover picker (from the game details view): the selectable images, installing the chosen image into the
    // override folder (COPY), and deleting the override. The lib only accepts a source path that is a direct image
    // file of the listed folders (`installCoverOverride`).
    async function listCoverImagesHandler() {
        try {
            return { ok: true, items: await listCoverImages() };
        } catch (err) {
            log(`Cover image listing error: ${err.message}`);
            return { ok: false, items: [] };
        }
    }

    async function setCoverOverride(payload) {
        if (!payload || typeof payload !== 'object') return { ok: false, error: 'invalid' };
        const res = await installCoverOverride({ key: str(payload.key, 600), srcPath: str(payload.path, 4096) });
        log(res.ok ? `Cover override set: ${payload.key}` : `Cover override error (${payload.key}): ${res.error}`);
        return res;
    }

    async function clearCoverOverride(key) {
        const res = await removeCoverOverride({ key: str(key, 600) });
        log(res.ok ? `Cover override removed: ${key}` : `Cover override removal error (${key}): ${res.error}`);
        return res;
    }

    // A screenshot of the game (the sidebar's zoomed viewer) as its manual cover or background (`target`). The game's screenshots are
    // re-listed from its metadata: main only copies a file that list holds (`installScreenshotOverride`).
    async function setArtFromScreenshot(payload) {
        const req = plainObject(payload) ? payload : {};
        const target = oneOf(req.target, /** @type {const} */ (['cover', 'hero']));
        const key = str(req.key, 600);
        const kind = str(req.kind, 64);
        const srcPath = str(req.path, PATH_MAX);
        if (!target || !key || !kind || !srcPath) return { ok: false, error: 'invalid' };
        const meta = await info.metadata.get(kind, primitiveMap(req.params), str(req.name, 600) || '');
        const shots = meta && meta.screenshots && Array.isArray(meta.screenshots.full) ? meta.screenshots.full : [];
        const root = target === 'hero' ? heroOverrideRoot() : coverOverrideRoot();
        const res = await installScreenshotOverride({ key, srcPath, screenshots: shots, root });
        log(res.ok ? `Screenshot as ${target}: ${key}` : `Screenshot as ${target} error (${key}): ${res.error}`);
        return res;
    }

    async function clearHeroOverride(key) {
        const res = await removeCoverOverride({ key: str(key, 600), root: heroOverrideRoot() });
        log(res.ok ? `Background override removed: ${key}` : `Background override removal error (${key}): ${res.error}`);
        return res;
    }

    return {
        getGameDetails, getGameFacets, listCoverImages: listCoverImagesHandler, setCoverOverride, clearCoverOverride, setArtFromScreenshot,
        clearHeroOverride,
        // main: after the startup warmup (the GameTDB indexes + the nlib / Steam store prefetch, lib/games/metadata/game-metadata.js); then
        // an open Games panel refetches its filter data (the first run's Steam store data arrives ~1.5 s a game after the panel opened)
        refreshGameMetadata: () => info.metadata.refreshGameMetadata().then(() => sendToRenderer('game-facets-changed')),
    };
}

/**
 * @param {Parameters<typeof createGameDetailsHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerGameDetailsIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerGameDetailsIpc');
    const h = createGameDetailsHandlers(deps);
    ipcMain.handle('get-game-details', (event, entry) => h.getGameDetails(entry));
    ipcMain.handle('get-game-facets', () => h.getGameFacets());
    ipcMain.handle('list-cover-images', () => h.listCoverImages());
    ipcMain.handle('set-cover-override', (event, payload) => h.setCoverOverride(payload));
    ipcMain.handle('clear-cover-override', (event, key) => h.clearCoverOverride(key));
    ipcMain.handle('set-art-from-screenshot', (event, payload) => h.setArtFromScreenshot(payload));
    ipcMain.handle('clear-hero-override', (event, key) => h.clearHeroOverride(key));
    return h;
}

module.exports = { createGameDetailsHandlers, registerGameDetailsIpc };
