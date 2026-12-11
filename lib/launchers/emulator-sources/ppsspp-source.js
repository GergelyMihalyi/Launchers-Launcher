// @ts-check
'use strict';

// PPSSPP in the emulator descriptor (the fields: ./emulator-sources.js `EmulatorSourceSpec`). The cover is read from the disc locally.

const shots = require('../../games/metadata/emulator-screenshots.js');

/** @type {import('./emulator-sources.js').EmulatorSourceFactory} */
const createSource = (ppsspp, kit) => ({
    platform: 'psp',
    scan: { root: ppsspp.ppssppConfigRoot },
    // a homebrew `.pbp` has no `discId` (its borrowed `DISC_ID` does not count, ppsspp-disc.js) → a path hash.
    launch: {
        gameId: (p) => ppsspp.ppssppGameId(p.discId || null, p.path),
        args: (p) => ppsspp.ppssppGameArgs(p.path),
        missingReason: 'Missing PPSSPP game path',
    },
    nativePlay: (p) => kit.fromPlaytimeMap(ppsspp.readPlaytime(ppsspp.ppssppConfigRoot()), p.discId),
    metadata: { rdb: { system: 'Sony - PlayStation Portable', serial: (p) => p.discId, rowSerial: (r) => r.discId } },
    screenshots: (p) => shots.ppssppShotDirs(ppsspp.ppssppConfigRoot(), p.discId),
    // the scanned rows' own `lastPlayedAt` (same worker-scan cache key as the list IPC — one scan, not two)
    recent: kit.scanRecent,
});

module.exports = { createSource };
