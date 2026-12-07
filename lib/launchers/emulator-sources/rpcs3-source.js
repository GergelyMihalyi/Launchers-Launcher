// @ts-check
'use strict';

// RPCS3 in the emulator descriptor (the fields: ./emulator-sources.js `EmulatorSourceSpec`). The cover (ICON0.PNG) comes ready — no download.

const shots = require('../../games/metadata/emulator-screenshots.js');
const { rpcs3LaunchSpec } = require('../../launch/launch-specs.js');

/** @type {import('./emulator-sources.js').EmulatorSourceFactory} */
const createSource = (rpcs3, kit) => ({
    platform: 'ps3',
    // `%RPCS3_GAMEID%:<id>`: RPCS3 resolves the path from its own `games.yml`; not added → native `rpcs3` (as the list's root)
    launch: {
        idParam: 'titleId', maxLen: 40, spec: (l, id) => rpcs3LaunchSpec(l, id),
        missingReason: 'Missing RPCS3 title ID', errorKey: 'err.rpcs3MissingTitleId',
    },
    loader: kit.cachedLoader(kit.activeRpcs3ConfigRoot),
    metadata: {
        gametdb: { db: 'ps3tdb', query: 'LANG=EN', rowKey: (r) => r.titleId, rowTdbId: (r) => r.titleId, paramKey: (p) => p.titleId },
    },
    screenshots: (p) => shots.rpcs3ShotDirs(kit.activeRpcs3ConfigRoot(), p.titleId),
    nativePlay: (p) => {
        if (!p.titleId) return null;
        const { lastPlayed, playtimeMs } = rpcs3.readPersistentSettings(kit.activeRpcs3ConfigRoot());
        if (!lastPlayed.has(p.titleId) && !playtimeMs.has(p.titleId)) return null;
        return { playtimeMs: playtimeMs.get(p.titleId) || 0, lastPlayedAt: lastPlayed.get(p.titleId) || null };
    },
    recent: () => rpcs3.findRecentlyPlayed(kit.activeRpcs3ConfigRoot(), kit.RECENT_MAX),
});

module.exports = { createSource };
