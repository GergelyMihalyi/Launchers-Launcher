// @ts-check
'use strict';

// Table of the HEAVY library scans runnable in the worker thread (`scan-worker.js` + `scan-pool.js`): each is the launcher module's RAW
// (uncached) scan — the TTL cache stays in the main process, the worker is stateless (apart from the modules' own file-signature caches).
// A new heavy source: 1 row here (main's `workerScans` builds the TTL caches from it); arguments and result go through structured clone.
// The launcher modules are required LAZILY. Background: docs/dev/infrastructure.md#worker-thread-scans

/** @type {Record<string, (...args: any[]) => any>} */
const SCAN_SOURCES = {
    melonds: (configRoot, manualDirs) => require('../launchers/melonds-library.js').findInstalledGames(configRoot, manualDirs),
    // EVERY ROM-folder-walking emulator scanner goes here (a ROM folder on NFS would freeze the UI on the main process). The roots are
    // computed by main (by the added variant); `extraDirs` = the game folder's system folders (lib/emu-setup/rom-root.js).
    ppsspp: (configRoot, extraDirs) => require('../launchers/ppsspp-library.js').findInstalledGames(configRoot, extraDirs),
    duckstation: (configRoot, extraDirs) => require('../launchers/duckstation-library.js').findInstalledGames(configRoot, undefined, extraDirs),
    pcsx2: (configRoot, extraDirs) => require('../launchers/pcsx2-library.js').findInstalledGames(configRoot, undefined, extraDirs),
    dolphin: (configRoot, cacheRoot, extraDirs) => require('../launchers/dolphin-library.js').findInstalledGames(configRoot, cacheRoot, extraDirs),
    cemu: (configRoot, dataRoot, extraDirs) => require('../launchers/cemu-library.js').findInstalledGames(configRoot, dataRoot, extraDirs),
    ryujinx: (configRoot, extraDirs) => require('../launchers/ryujinx-library.js').findInstalledGames(configRoot, extraDirs),
    // ROM folders of the flatpak emulators + realpath (lib/launchers/rom-access.js — the existence filter would block on NFS).
    romDirs: (id, ...args) => require('../launchers/rom-access.js').readRomDirs(id, args),
    retroAll: (retroarchRoot) => require('../launchers/retroarch-library.js').findAllGames(retroarchRoot),
    // Not a library scan: the GameTDB database (a ~10 MB XML in a zip) → the metadata of the machine's games (lib/games/metadata/gametdb-metadata.js).
    gametdb: (zipPath, ids) => require('../games/metadata/gametdb-metadata.js').indexGameTdbZip(zipPath, ids),
    // Not a library scan: one RetroArch playlist × its libretro `.rdb` → the details of its games (lib/games/metadata/retroarch-metadata.js).
    retroarchMeta: (lplPath, rdbPath) => require('../games/metadata/retroarch-metadata.js').indexRetroarchPlaylist(lplPath, rdbPath),
    // Not a library scan: a libretro `.rdb` × the machine's PS2 / PSP serials → their details (lib/games/metadata/rdb-serial-metadata.js).
    rdbSerialMeta: (rdbPath, serials) => require('../games/metadata/rdb-serial-metadata.js').indexRdbSerials(rdbPath, serials),
};

/**
 * Runs a source synchronously (the shared core of the worker AND the in-process fallback).
 * @param {string} source
 * @param {any[]} args
 */
function runScan(source, args) {
    const fn = SCAN_SOURCES[source];
    if (!fn) throw new Error(`unknown scan source: ${source}`);
    return fn(...(Array.isArray(args) ? args : []));
}

module.exports = { SCAN_SOURCES, runScan };
