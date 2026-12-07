// @ts-check
'use strict';

// PCSX2 in the emulator descriptor (the fields: ./emulator-sources.js `EmulatorSourceSpec`).

const shots = require('../../games/metadata/emulator-screenshots.js');

/** @type {import('./emulator-sources.js').EmulatorSourceFactory} */
const createSource = (pcsx2, kit) => ({
    platform: 'ps2',
    scan: { root: pcsx2.pcsx2ConfigRoot },
    launch: {
        gameId: (p) => pcsx2.pcsx2GameId(p.serial || null, p.path),
        args: (p) => pcsx2.pcsx2GameArgs(p.path),
        missingReason: 'Missing PCSX2 disc image path',
    },
    ensureCovers: pcsx2.ensurePcsx2Covers,
    resolveCover: (p) => pcsx2.resolvePcsx2Cover(p.serial),
    nativePlay: (p) => kit.fromPlaytimeMap(pcsx2.readPlaytime(pcsx2.pcsx2ConfigRoot()), p.serial),
    metadata: { rdb: { system: 'Sony - PlayStation 2', serial: (p) => p.serial, rowSerial: (r) => r.serial } },
    screenshots: (p) => shots.pcsx2ShotDirs(pcsx2.pcsx2ConfigRoot(), p.serial),
    // the scanned rows' own `lastPlayedAt` (same worker-scan cache key as the list IPC — one scan, not two)
    recent: kit.scanRecent,
});

module.exports = { createSource };
