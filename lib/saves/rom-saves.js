// @ts-check
'use strict';

// The melonDS `.sav` files next to the ROMs (melonDS's default when `SaveFilePath` is not set), with their sizes — runs ONLY in the scan
// child (lib/scan/scan-sources.js `melondsRomSaves`): the ROM folders may sit on a `hard` NFS mount, which main never touches.

const fs = require('fs');
const { walkFilesByExtension } = require('../dir-browse.js');

const SAV_EXT = new Set(['.sav']);

/**
 * @param {string[]} configRoots the melonDS config roots whose `melonDS.toml` sets no `SaveFilePath`
 * @param {string[]} manualDirs the `melondsRomDirs` key
 * @returns {Array<{ path: string, bytes: number }>}
 */
function findMelondsRomSaves(configRoots, manualDirs) {
    const { readGameDirs } = require('../launchers/melonds-library.js');
    const manual = Array.isArray(manualDirs) ? manualDirs : [];
    const dirs = new Set((Array.isArray(configRoots) ? configRoots : []).flatMap((root) => readGameDirs(root, manual)));
    const out = [];
    for (const dir of dirs) {
        for (const file of walkFilesByExtension(dir, SAV_EXT)) {
            try { out.push({ path: file, bytes: fs.statSync(file).size }); } catch (err) { /* vanished meanwhile */ }
        }
    }
    return out;
}

module.exports = { findMelondsRomSaves };
