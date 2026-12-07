// @ts-check
'use strict';

// Cemu in the emulator descriptor (the fields: ./emulator-sources.js `EmulatorSourceSpec`). The cover is decoded locally (TGA → PNG).

const cemuPlayStats = require('../cemu-playstats.js');

/** @type {import('./emulator-sources.js').EmulatorSourceFactory} */
const createSource = (cemu, kit) => {
    const mlc = () => cemu.mlcRoot(cemu.cemuConfigRoot(), cemu.cemuDataRoot());
    return {
        platform: 'wiiu',
        scan: { root: cemu.cemuConfigRoot, roots: () => [cemu.cemuDataRoot()] },
        launch: {
            gameId: (p) => cemu.cemuGameId(p.titleId || null, p.path),
            args: (p) => cemu.cemuGameArgs(p.path),
            missingReason: 'Missing Cemu game path',
        },
        // the emulated Wii U's `PlayStats.dat` (whole minutes + the DAY of the last play)
        nativePlay: (p) => (p.titleId ? cemuPlayStats.readPlayStats(mlc()).get(String(p.titleId).toLowerCase()) || null : null),
        // `nativeRecent`: the launch-time `recentGames.cemu` + the bookkeeping on the scanned rows (read fresh, as Ryujinx's)
        recent: async () => cemuPlayStats.recentFromGames(await kit.scan(), cemuPlayStats.readPlayStats(mlc()), kit.RECENT_MAX),
        // the index maps the entry's `titleId` to the product id (`meta.xml` product_code + company_code)
        metadata: {
            gametdb: { db: 'wiiutdb', query: 'LANG=EN', rowKey: (r) => r.titleId, rowTdbId: (r) => r.productId, paramKey: (p) => p.titleId },
        },
    };
};

module.exports = { createSource };
