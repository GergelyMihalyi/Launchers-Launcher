// @ts-check
'use strict';

// The downloads domain: builds the download activity (lib/downloads/) — every lib/net.js download attributed to a launcher by its target
// folder, plus the install / update jobs the other domains begin — and serves it to the top bar's download chips
// (renderer/home/download-status.js): the `get-download-activity` query + the `download-activity-changed` push.
// Background: docs/dev/infrastructure.md#download-activity

const path = require('path');
const { createDownloadActivity, launcherLabel } = require('../downloads/download-activity.js');
const { downloadOwner, gameTdbOwnersOf } = require('../downloads/download-owner.js');
const { dataHome } = require('../xdg.js');
const { requireDeps } = require('./require-deps.js');

/**
 * @param {object} deps
 * @param {import('../types.js').IpcMainLike} deps.ipcMain
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {(msg: string) => void} deps.log
 * @param {(fn: ReturnType<typeof createDownloadActivity>['observe']) => void} deps.setDownloadObserver lib/net.js
 * @param {() => any[]} deps.getLaunchers the added launchers (their own name / icon / accent)
 * @param {any[]} deps.launcherCatalog `data/launcher-catalog.json` (a launcher being installed is not added yet)
 * @param {() => string} deps.retroarchConfigRoot the active variant's root (its `thumbnails/`)
 * @param {Record<string, any>} deps.emulatorSources the descriptors (which emulator a GameTDB database belongs to)
 * @param {string} [deps.coversRoot] tests
 */
function registerDownloadsIpc(deps) {
    requireDeps(deps, ['ipcMain', 'sendToRenderer', 'log', 'setDownloadObserver', 'getLaunchers', 'launcherCatalog', 'retroarchConfigRoot',
        'emulatorSources'], 'registerDownloadsIpc');
    const { ipcMain, sendToRenderer, log, setDownloadObserver, getLaunchers, launcherCatalog, retroarchConfigRoot, emulatorSources } = deps;
    const coversRoot = deps.coversRoot || path.join(dataHome(), 'launchers-launcher', 'covers');
    const gameTdbOwners = gameTdbOwnersOf(emulatorSources);
    const downloads = createDownloadActivity({
        onChange: (items) => sendToRenderer('download-activity-changed', { items }),
        labelOf: (id) => launcherLabel(id, getLaunchers(), launcherCatalog),
        ownerOf: (dest) => downloadOwner(dest, { coversRoot, retroarchRoot: retroarchConfigRoot(), gameTdbOwners }),
        log,
    });
    setDownloadObserver(downloads.observe);
    ipcMain.handle('get-download-activity', () => ({ ok: true, items: downloads.snapshot() }));
    return downloads;
}

module.exports = { registerDownloadsIpc };
