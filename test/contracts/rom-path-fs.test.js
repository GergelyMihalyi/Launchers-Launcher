'use strict';

// The modules that look at a game's path or the game folder use NO `fs` in the main process: the games may sit on a `hard` NFS mount
// whose server sleeps — a sync call freezes main until it is back, an async one holds one of libuv's four pool threads for good (and
// the DNS of every download with it). They ask a short-lived process with a timeout instead (lib/launch/rom-file-check.js,
// lib/emu-setup/rom-root-probe.js). A listed exception names the path it touches and why that is never a game path.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');

/** file → the `fs.` calls it may make, with the reason */
const ROM_PATH_MODULES = {
    'lib/launch/rom-file-check.js': {},
    'lib/emu-setup/rom-root.js': {},
    'lib/emu-setup/rom-root-probe.js': {},
    'lib/emu-setup/retroarch-scan.js': {},
    'lib/games/game-details.js': {},
    'lib/ipc/emu-setup-ipc.js': { readdirSync: 'the Ryujinx firmware folder in its own config root ($HOME), not the game folder' },
    'lib/dir-list-probe.js': {},
    'lib/ipc/game-sources-ipc.js': {},
    'lib/emu-setup/bios-import.js': {},
    'lib/saves/save-sources.js': {
        readdir: 'the emulators\' own save folders; the melonDS ROM folders go through `findRomSaves` (the scan child)',
        lstat: 'the same save folders',
    },
    'lib/games/metadata/local-screenshots.js': {
        readdir: 'the emulators\' own screenshot folders; a folder in the game folder (`gameFolder`) is listed out of process',
        stat: 'the same screenshot folders',
    },
    // runs ONLY in the scan child (SCAN_SOURCES.custom) — the rest of the module is pure
    'lib/launchers/custom-roms-library.js': { readdirSync: 'the walk, in the scan child only' },
    // runs ONLY in the scan child (SCAN_SOURCES.rpcs3) — except `readPersistentSettings` (the config root in $HOME, `nativePlay`)
    'lib/launchers/rpcs3-library.js': {
        readFileSync: 'games.yml / persistent_settings.dat in the config root; PARAM.SFO in the scan child', statSync: 'in the scan child',
    },
};

test('the game-path modules make no fs call beyond their listed exceptions', () => {
    for (const [rel, allowed] of Object.entries(ROM_PATH_MODULES)) {
        const src = fs.readFileSync(path.join(root, rel), 'utf8');
        const calls = [...src.matchAll(/\bfs(?:p|\.promises)?\.(\w+)\(/g)].map((m) => m[1]);
        const extra = [...new Set(calls)].filter((c) => !Object.prototype.hasOwnProperty.call(allowed, c));
        assert.deepEqual(extra, [], `${rel}: ${extra.join(', ')} — ask a process with a timeout (rom-file-check / rom-root-probe)`);
    }
});
