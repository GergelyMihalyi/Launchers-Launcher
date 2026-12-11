// @ts-check
'use strict';

// Ryujinx in the emulator descriptor (the fields: ./emulator-sources.js `EmulatorSourceSpec`).

const shots = require('../../games/metadata/emulator-screenshots.js');

/** @type {import('./emulator-sources.js').EmulatorSourceFactory} */
const createSource = (ryujinx, kit) => ({
    platform: 'switch',
    scan: { root: ryujinx.ryujinxConfigRoot },
    launch: {
        gameId: (p) => ryujinx.ryujinxGameId(p.titleId || null, p.path),
        args: (p) => ryujinx.ryujinxGameArgs(p.path),
        missingReason: 'Missing Ryujinx ROM path',
    },
    metadata: { nlib: { titleId: (p) => p.titleId, rowTitleId: (r) => r.titleId } },
    screenshots: (p, name) => shots.ryujinxShotDirs(ryujinx.ryujinxConfigRoot(), p.titleId, name),
    ensureCovers: ryujinx.ensureRyujinxCovers,
    resolveCover: (p) => ryujinx.resolveRyujinxCover(p.titleId),
    // Ryujinx's own per-game `metadata.json` (playtime + last start)
    nativePlay: (p) => ryujinx.readGameMetadata(ryujinx.ryujinxConfigRoot(), p.titleId),
    // `nativeRecent`: the launch-time `recentGames.ryujinx` + the bookkeeping on the scanned rows (the scan carries no play time — the file
    // is read fresh, so there is no module cache to invalidate)
    recent: async () => ryujinx.recentFromGames(await kit.scan(), ryujinx.readPlaytime(ryujinx.ryujinxConfigRoot()), kit.MAX_RECENT),
});

module.exports = { createSource };
