// @ts-check
'use strict';

// Table of the HEAVY library scans run in a scan child process (`scan-worker.js`, `scan-pool.js`): each is the launcher module's RAW
// (uncached) scan — the TTL cache stays in the main process, the child is stateless (apart from the modules' own file-signature caches).
// A new heavy source: 1 row here (main's `workerScans` builds the TTL caches from it); arguments and result go through structured clone.
// The launcher modules are required LAZILY. Background: docs/dev/infrastructure.md#scan-child-processes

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
    // The custom ROM-folder sources (lib/launchers/custom-roms-library.js) — the normalized config list is the argument (the cache key).
    custom: (sources) => require('../launchers/custom-roms-library.js').findAllCustomGames(sources),
    // Not a library scan: the melonDS `.sav` files next to the ROMs, for the save backup (lib/saves/save-sources.js).
    melondsRomSaves: (configRoots, manualDirs) => require('../saves/rom-saves.js').findMelondsRomSaves(configRoots, manualDirs),
    // Not a library scan: a BIOS folder's recognized files (lib/emu-setup/bios-folder-scan.js) — the user's BIOS folder (in the game
    // folder, `rom` lane) and the emulators' own ones (local files, `local` lane).
    biosFolder: (dir) => require('../emu-setup/bios-folder-scan.js').scanBiosFolder(dir),
    // RPCS3 walks no ROM folder, but reads each registered game's PARAM.SFO / ICON0.PNG — the games sit in the game folder (NFS) too.
    rpcs3: (configRoot) => require('../launchers/rpcs3-library.js').findInstalledGames(configRoot),
    // ROM folders of the flatpak emulators + realpath (lib/launchers/rom-access.js — the existence filter would block on NFS).
    romDirs: (id, ...args) => require('../launchers/rom-access.js').readRomDirs(id, args),
    retroAll: (retroarchRoot) => require('../launchers/retroarch-library.js').findAllGames(retroarchRoot),
    // Not a library scan: the GameTDB database (a ~10 MB XML in a zip) → the metadata of the machine's games (lib/games/metadata/gametdb-metadata.js).
    gametdb: (zipPath, ids) => require('../games/metadata/gametdb-metadata.js').indexGameTdbZip(zipPath, ids),
    // Not a library scan: one RetroArch playlist × its libretro `.rdb` → the details of its games (lib/games/metadata/retroarch-meta-index.js).
    retroarchMeta: (lplPath, rdbPath) => require('../games/metadata/retroarch-meta-index.js').indexRetroarchPlaylist(lplPath, rdbPath),
    // Not a library scan: a libretro `.rdb` × the machine's PS2 / PSP serials → their details (lib/games/metadata/rdb-serial-metadata.js).
    rdbSerialMeta: (rdbPath, serials) => require('../games/metadata/rdb-serial-metadata.js').indexRdbSerials(rdbPath, serials),
};

// The sources that read only the machine's own files (RetroArch playlists / databases, the downloaded GameTDB zip) run in the `local`
// lane (lib/scan/scan-lanes.js), so a scan stuck on a sleeping NAS never queues them. Every other source — each ROM-folder walker, and a
// new source by default — is the `rom` lane.
const LOCAL_SCAN_SOURCES = new Set(['retroAll', 'gametdb', 'retroarchMeta', 'rdbSerialMeta']);

/** @param {string} source @returns {'rom' | 'local'} */
function scanLane(source) {
    return LOCAL_SCAN_SOURCES.has(source) ? 'local' : 'rom';
}

/**
 * Runs a source synchronously (the shared core of the scan child AND the in-process fallback).
 * @param {string} source
 * @param {any[]} args
 */
function runScan(source, args) {
    const fn = SCAN_SOURCES[source];
    if (!fn) throw new Error(`unknown scan source: ${source}`);
    return fn(...(Array.isArray(args) ? args : []));
}

module.exports = { SCAN_SOURCES, LOCAL_SCAN_SOURCES, scanLane, runScan };
