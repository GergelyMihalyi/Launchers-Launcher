// @ts-check
'use strict';

// DuckStation in the emulator descriptor (the fields: ./emulator-sources.js `EmulatorSourceSpec`).

const shots = require('../../games/metadata/emulator-screenshots.js');

/** @type {import('./emulator-sources.js').EmulatorSourceFactory} */
const createSource = (duckstation, kit) => {
    // The covers go by the gamedb's region-tagged name, which only the scanned rows carry (`coverName`) — the recent / favorite entries
    // get it by serial from the (cached) scan.
    const ensureCovers = async (list, opts) => {
        let games = [];
        try { games = await kit.scan(); } catch (err) { /* no names → the plain name */ }
        return duckstation.ensureDuckstationCovers(list, { ...opts, coverNames: duckstation.coverNamesBySerial(games) });
    };
    return {
        platform: 'psx',
        scan: { root: duckstation.duckstationConfigRoot },
        launch: {
            gameId: (p) => duckstation.duckstationGameId(p.serial || null, p.path),
            args: (p) => duckstation.duckstationGameArgs(p.path),
            missingReason: 'Missing DuckStation disc image path',
        },
        ensureCovers,
        resolveCover: (p) => duckstation.resolveDuckstationCover(p.serial),
        // a multi-disc row carries its first disc's serial — the playtime of every disc of its set
        nativePlay: (p) => kit.fromPlaytimeMap(
            duckstation.readPlaytime(duckstation.duckstationConfigRoot()), duckstation.duckstationDiscSerials(p.serial)),
        metadata: { psGameDb: { file: () => duckstation.duckstationGameDbFile(), serial: (p) => p.serial, rowSerial: (r) => r.serial } },
        screenshots: (p, name) => shots.duckstationShotDirs(duckstation.duckstationConfigRoot(), name),
        // the scanned rows' own `lastPlayedAt` (same worker-scan cache key as the list IPC — one scan, not two)
        recent: kit.scanRecent,
        // a moved `gamedb.yaml` (a new flatpak layout) silently costs the names + covers — say it in the log once
        onStartup: ({ log }) => {
            if (duckstation.duckstationGameDbMissing()) {
                (log.warn || log)(`DuckStation: gamedb.yaml not found (looked in: ${duckstation.duckstationResourcesDirs().join(', ')})`);
            }
        },
    };
};

module.exports = { createSource };
