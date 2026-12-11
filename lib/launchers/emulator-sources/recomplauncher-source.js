// @ts-check
'use strict';

// RecompLauncher in the emulator descriptor (the fields: ./emulator-sources.js `EmulatorSourceSpec`). Not an emulator: the installed
// recomps of RecompLauncher's `library.json`, played THROUGH it (`--play <id>` waits for the game).

const { variantExecSpec } = require('../../launch/launch-specs.js');
const { recompNeedsSetup } = require('../recomplauncher-setup.js');
const { recompGameRunning } = require('../recomplauncher-playing.js');

/** @type {import('./emulator-sources.js').EmulatorSourceFactory} */
const createSource = (recomp, kit) => {
    const root = () => recomp.recomplauncherDataRoot();
    return {
        platform: 'pc', // native PC ports
        launch: {
            idParam: 'recompId', maxLen: 120, valid: recomp.isRecompId,
            // not added → the native `recomplauncher` (.deb / Arch package; no Flathub build yet)
            spec: (l, id) => (l ? variantExecSpec(l, recomp.recomplauncherGameArgs(id))
                : { cmd: 'recomplauncher', args: recomp.recomplauncherGameArgs(id).slice(2) }),
            missingReason: 'Missing RecompLauncher game id', errorKey: 'err.recomplauncherMissingId',
            // its setup window (Easy Setup asking for the game files) would hand the env to every game started from it
            envBlocked: (id) => (recompNeedsSetup(root(), id) ? 'setup' : ''),
        },
        loader: kit.cachedLoader(root),
        nativePlay: (p) => (p.recompId ? recomp.readPlaytime(root(), p.recompId) : null),
        // details: the facts + hero of its catalog copy (lib/games/metadata/recomp-metadata.js)
        metadata: {
            recomp: {
                entry: (p) => recomp.catalogEntryFor(root(), p.recompId),
                cachedImage: (url) => recomp.cachedImagePath(root(), url),
                key: (p) => p.recompId,
            },
        },
        // the cover: RecompLauncher's own cached picture, else downloaded from its catalog's address
        ensureCovers: (list, opts) => recomp.ensureRecomplauncherCovers(list, opts),
        resolveCover: (p) => recomp.resolveRecompCover(root(), p.recompId),
        recent: () => recomp.findRecentlyPlayed(root(), kit.MAX_RECENT),
        // its `--play` instance stays running after the game (registry `outlivesGame`): kept while its setup page may be open (the game
        // still asks for its files) or a game of it runs (one started from its own window)
        afterGame: {
            keepReason: (id) => (recompNeedsSetup(root(), id) ? 'setup' : (recompGameRunning(root()) ? 'playing' : '')),
        },
    };
};

module.exports = { createSource };
