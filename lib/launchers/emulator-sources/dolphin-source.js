// @ts-check
'use strict';

// Dolphin in the emulator descriptor (the fields: ./emulator-sources.js `EmulatorSourceSpec`). `TimePlayed.ini` holds the total only, no
// timestamp — so "recently played" stays booked at launch time (no `recent`).

const shots = require('../../games/metadata/emulator-screenshots.js');

/** @type {import('./emulator-sources.js').EmulatorSourceFactory} */
const createSource = (dolphin) => ({
    platform: dolphin.dolphinPlatform, // GameCube or Wii by the Game ID
    scan: { root: dolphin.dolphinConfigRoot, roots: () => [dolphin.dolphinCacheRoot()] },
    launch: {
        gameId: (p) => dolphin.dolphinGameId(p.gameId || null, p.path),
        args: (p) => dolphin.dolphinGameArgs(p.path),
        missingReason: 'Missing Dolphin disc image path',
    },
    metadata: {
        gametdb: {
            db: 'wiitdb', query: 'LANG=EN&GAMECUBE=TRUE&WIIWARE=TRUE', // without GAMECUBE the GameCube games are missing (measured)
            rowKey: (r) => r.gameId, rowTdbId: (r) => r.gameId, paramKey: (p) => p.gameId,
        },
    },
    screenshots: (p) => shots.dolphinShotDirs(dolphin.dolphinDataRoot(), p.gameId),
    ensureCovers: dolphin.ensureDolphinCovers,
    // `dolphinCacheRoot()` is cheap and pure (the favorite list is small)
    resolveCover: (p) => dolphin.resolveDolphinCover(dolphin.dolphinCacheRoot(), p.gameId),
    nativePlay: (p) => {
        const ms = p.gameId ? dolphin.readTimePlayed(dolphin.dolphinConfigRoot()).get(p.gameId) : null;
        return ms ? { playtimeMs: ms, lastPlayedAt: null } : null;
    },
});

module.exports = { createSource };
