'use strict';

// The templates of the files `npm run new-emulator` creates for a new emulator (./new-emulator.js): the library skeleton, its test, its
// descriptor and its docs page — each a pure function of the parsed options.

const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** @param {{ id: string, name: string, flatpak: string, exts: string[] }} o */
function docTemplate(o) {
    return `# ${o.name}

\`lib/launchers/${o.id}-library.js\` (descriptor: \`lib/launchers/emulator-sources/${o.id}-source.js\`); flatpak \`${o.flatpak}\`.
TODO: the format gotchas, the verified facts (and what is NOT verified), the cover source, how "recently played" works, the launch CLI
flags.
`;
}

/** @param {{ id: string, name: string, flatpak: string, exts: string[] }} o */
function sourceTemplate(o) {
    return `// @ts-check
'use strict';

// ${o.name} in the emulator descriptor (the fields: ./emulator-sources.js \`EmulatorSourceSpec\`) — GENERATED SKELETON
// (tools/new-emulator/). Cover, native playtime, recent, metadata, screenshots: the library TODOs + the \`EmulatorSourceSpec\` fields.

/** @type {import('./emulator-sources.js').EmulatorSourceFactory} */
const createSource = (lib) => ({
    platform: null, // TODO: its shared/facet-vocabulary.js id (the Games panel's platform filter)
    // worker scan (the ROM folder may be on NFS — it would freeze the main process); the ROM visibility check gets the same roots
    scan: { root: lib.${o.id}ConfigRoot },
    launch: {
        gameId: (p) => lib.${o.id}GameId(null, p.path),
        args: (p) => lib.${o.id}GameArgs(p.path),
        missingReason: 'Missing ${o.name} ROM path',
    },
});

module.exports = { createSource };
`;
}

/** @param {{ id: string, name: string, flatpak: string, exts: string[] }} o */
function libraryTemplate(o) {
    const C = o.id.toUpperCase();
    const appName = o.flatpak.split('.').pop();
    return `// @ts-check
'use strict';

// ${o.name} game discovery — GENERATED SKELETON (tools/new-emulator/).
// TODO for the real integration (see docs/dev/launchers/README.md "Adding an emulator"):
//   - the ROM folders from the emulator's OWN config (now: \`<configRoot>/roms\` + the game folder's \`extraDirs\`);
//   - a real id (serial / title ID) from the file header → first argument of \`${o.id}GameId\`;
//   - cover: \`createCoverStore(<id>, ext)\` of ./shared/cover-cache.js (+ a CACHE_ORIGINS row in lib/games/art-origin.js) — \`local(key, produce)\` for an icon decoded from the
//     game, or \`downloader({ keyField, url, label })\` as \`ensure${cap(o.id)}Covers\` → registry \`networkCover\`;
//   - "recently played" (the emulator's own bookkeeping as the rows' \`lastPlayedAt\` → registry \`derivedRecent\` + \`recent:
//     kit.scanRecent\` in the descriptor, or launch-time bookkeeping — a registry row that is NOT \`derivedRecent\` → launch-ipc records
//     it automatically);
//   - the launch CLI flags (\`${o.id}GameArgs\`: fullscreen, batch mode) — verify live!
//   - the native root, if it differs from the XDG equivalent (the \`native\` option of \`appConfigRoot\`).

const path = require('path');
const { appConfigRoot } = require('../xdg.js');
const { filterExistingDirs, walkFilesByExtension } = require('../dir-browse.js');
const { pathHashId, cleanFilenameLabel, sortGamesByName } = require('./shared/game-id.js');

const ${C}_FLATPAK_ID = '${o.flatpak}';
const ${C}_APP_NAME = '${appName}';
const ROM_EXTENSIONS = new Set(${JSON.stringify(o.exts)});

function ${o.id}ConfigRoot() {
    return appConfigRoot(${C}_FLATPAK_ID, ${C}_APP_NAME);
}

// The folders the scan walks: the emulator's own list + the game folder's system folders (\`extraDirs\`, lib/emu-setup/rom-root.js),
// the existing ones only. ALSO the ROM visibility check calls it (lib/launchers/rom-access.js, the descriptor's \`romDirArgs\`).
// TODO: read the game folders from the emulator's own config (now: \`<configRoot>/roms\`).
/** @param {string} configRoot @param {string[]} [extraDirs] */
function readGameDirs(configRoot, extraDirs = []) {
    return filterExistingDirs([path.join(configRoot, 'roms'), ...(Array.isArray(extraDirs) ? extraDirs : [])]);
}

// Stable id: the real one (serial / title ID), otherwise a path-hash substitute.
/** @param {string|null} realId @param {string} romPath */
function ${o.id}GameId(realId, romPath) {
    return realId || pathHashId(romPath);
}

// The launch argument list (flatpak form: \`run <appid> …\` — for the native variant
// \`variantExecSpec\` in lib/ipc/launch-ipc.js strips the prefix). Called by the descriptor's
// \`launch.args\` (lib/launchers/emulator-sources/${o.id}-source.js).
/** @param {string} romPath */
function ${o.id}GameArgs(romPath) {
    return ['run', ${C}_FLATPAK_ID, romPath];
}

// The RAW scan — it runs in the scan child process (lib/scan/scan-sources.js), with the SAME arguments as the descriptor's \`romDirArgs\`.
/** @param {string} configRoot @param {string[]} [extraDirs] */
function findInstalledGames(configRoot, extraDirs = []) {
    const games = [];
    const seen = new Set();
    for (const dir of readGameDirs(configRoot, extraDirs)) {
        for (const file of walkFilesByExtension(dir, ROM_EXTENSIONS)) {
            const id = ${o.id}GameId(null, file);
            if (seen.has(id)) continue;
            seen.add(id);
            games.push({ id, name: cleanFilenameLabel(path.basename(file)), path: file, cover: null });
        }
    }
    return sortGamesByName(games);
}


module.exports = {
    ${C}_FLATPAK_ID, ${o.id}ConfigRoot, readGameDirs, ${o.id}GameId, ${o.id}GameArgs, findInstalledGames,
};
`;
}

/** @param {{ id: string, name: string, flatpak: string, exts: string[] }} o */
function testTemplate(o) {
    const ext = o.exts[0];
    return `'use strict';

// lib/launchers/${o.id}-library.js — GENERATED SKELETON test (tools/new-emulator/); extend it
// together with the real format logic (for fixtures: test/helpers/fixtures.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const lib = require('../../lib/launchers/${o.id}-library.js');

test('findInstalledGames — the ${o.exts.join('/')} files of the ROM folder + the game folder, the name from the file name, a path-hash id', () => {
    const root = tmpDir();
    const gameFolder = tmpDir();
    writeFile(root, 'roms/Some_Game${ext}', 'x');
    writeFile(root, 'roms/readme.txt', 'x');
    writeFile(gameFolder, 'Other_Game${ext}', 'x');
    const games = lib.findInstalledGames(root, [gameFolder]);
    assert.deepEqual(games.map((g) => g.name), ['Other Game', 'Some Game']);
    assert.equal(games[1].path, path.join(root, 'roms', 'Some_Game${ext}'));
    assert.equal(games[1].id, lib.${o.id}GameId(null, games[1].path));
    assert.deepEqual(lib.findInstalledGames(path.join(root, 'missing')), []);
});

test('readGameDirs — the existing folders only (the ROM visibility check reads the same list)', () => {
    const root = tmpDir();
    writeFile(root, 'roms/x${ext}', 'x');
    assert.deepEqual(lib.readGameDirs(root, [path.join(root, 'missing')]), [path.join(root, 'roms')]);
});
`;
}

module.exports = { docTemplate, sourceTemplate, libraryTemplate, testTemplate };
