// @ts-check
'use strict';

// The channels of the RetroArch launcher menu's "Download missing covers" page: the per-system plan, one system's estimate (the
// libretro-thumbnails listing), start / cancel of the background job, and its state push (`retroarch-covers-state`). The job itself:
// lib/games/retroarch-cover-bulk.js. Background: docs/dev/launchers/retroarch.md#download-every-missing-cover

const { requireDeps } = require('./require-deps.js');
const { str } = require('../validate.js');
const { createRetroarchCoverBulk } = require('../games/retroarch-cover-bulk.js');
const { retroarchThumbnailPath, isSystemDirName } = require('../launchers/retroarch-library.js');

/** A system name from the renderer: one folder name, or null. @param {unknown} v */
function systemArg(v) {
    const s = str(v, 200);
    return s && isSystemDirName(s) ? s : null;
}

/**
 * @param {Object} deps
 * @param {import('../types.js').IpcMainLike} deps.ipcMain
 * @param {import('../types.js').Logger} deps.log
 * @param {(label: string, fn: () => any) => Promise<{ ok: boolean, items: any[] }>} deps.safeList
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {{ getCoverDownload: () => boolean }} deps.prefs
 * @param {(url: string, dest: string) => Promise<any>} deps.downloadFile the shared (miss-cached) cover download
 * @param {{ lookup: (system: string) => Promise<any> }} deps.thumbIndex
 * @param {() => string} deps.retroarchConfigRoot
 * @param {(id: string) => Promise<any>} deps.loadGames the `GAME_LOADERS` entry point (lib/games/game-loaders.js)
 * @param {(id: string) => void} deps.invalidateGameSource
 */
function registerRetroarchCoversIpc(deps) {
    requireDeps(deps, [
        'ipcMain', 'log', 'safeList', 'sendToRenderer', 'prefs', 'downloadFile', 'thumbIndex', 'retroarchConfigRoot', 'loadGames',
        'invalidateGameSource',
    ], 'registerRetroarchCoversIpc');
    const { ipcMain, log, safeList, sendToRenderer, prefs, loadGames, invalidateGameSource } = deps;
    const bulk = createRetroarchCoverBulk({
        retroarchConfigRoot: deps.retroarchConfigRoot,
        loadAll: () => loadGames('retroAll'),
        thumbIndex: deps.thumbIndex,
        download: deps.downloadFile,
        thumbnailPath: retroarchThumbnailPath,
        isSystemDirName,
        downloadOn: () => prefs.getCoverDownload(),
        onState: (state) => sendToRenderer('retroarch-covers-state', state),
        // the lists resolved their covers at scan time → rescanned, so the new pictures show
        onSystemDone: () => { invalidateGameSource('retroSystems'); invalidateGameSource('retroAll'); },
        log,
    });

    ipcMain.handle('get-retroarch-cover-plan', async () => ({
        ...(await safeList('RetroArch cover plan error', () => bulk.plan())),
        downloadOn: !!prefs.getCoverDownload(),
        job: bulk.state(),
    }));
    ipcMain.handle('estimate-retroarch-covers', async (event, system) => {
        const s = systemArg(system);
        if (!s) return { ok: false };
        try {
            return { ok: true, ...(await bulk.estimate(s)) };
        } catch (err) {
            log(`RetroArch cover estimate error (${s}): ${err.message}`);
            return { ok: false };
        }
    });
    // `system` null = every system with missing covers
    ipcMain.on('start-retroarch-covers', (event, system) => {
        const s = system == null ? null : systemArg(system);
        if (system != null && !s) return;
        bulk.start(s).catch((err) => log(`RetroArch cover download error: ${err.message}`));
    });
    ipcMain.on('cancel-retroarch-covers', () => bulk.cancel());
    return bulk;
}

module.exports = { registerRetroarchCoversIpc };
