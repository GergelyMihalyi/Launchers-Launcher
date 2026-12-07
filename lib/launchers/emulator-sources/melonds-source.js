// @ts-check
'use strict';

// melonDS in the emulator descriptor (the fields: ./emulator-sources.js `EmulatorSourceSpec`). The cover is the ROM's own icon.

/** @type {import('./emulator-sources.js').EmulatorSourceFactory} */
const createSource = (melonds, kit) => ({
    platform: 'nds',
    // the ROM folders: melonDS's own `melonDS.toml` + the `melondsRomDirs` config key + the game folder's `nds`
    scan: { root: melonds.melondsConfigRoot, dirs: () => [...(kit.config.get('melondsRomDirs', []) || []), ...kit.rootDirs()] },
    // `archiveEntry` ONLY for a ROM opened from a zip archive (for the `-a` flag) — the path hash includes it too, so two ROMs of one zip do
    // not collide. melonDS has no controller exit of its own: PS + Select (held) closes it, like any launched app.
    launch: {
        gameId: (p) => melonds.melondsGameId(p.gamecode || null, p.path, p.archiveEntry || null),
        args: (p) => melonds.melondsGameArgs(p.path, p.archiveEntry || null),
        missingReason: 'Missing melonDS ROM path',
    },
    metadata: {
        gametdb: { db: 'dstdb', query: 'LANG=EN', rowKey: (r) => r.gamecode, rowTdbId: (r) => r.gamecode, paramKey: (p) => p.gamecode },
    },
});

module.exports = { createSource };
