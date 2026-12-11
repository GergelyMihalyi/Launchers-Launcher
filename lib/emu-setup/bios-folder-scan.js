// @ts-check
'use strict';

// The recognized BIOS / firmware / key files of a folder (hidden entries skipped; only files of a catalog size are read and hashed) —
// SYNCHRONOUS, it runs only in the scan child (lib/scan/scan-sources.js `biosFolder` for the user's BIOS folder, which sits in the game
// folder — maybe a sleeping NAS — and the emulators' own folders, which can be a NAS view too). Background: docs/dev/emu-setup.md#bios-and-keys

const fs = require('fs');
const path = require('path');
const { identifyBiosFile, worthHashing, KEY_FILES } = require('./bios-catalog.js');

/** How deep a BIOS folder is walked (EmuDeck keeps e.g. `bios/dc/`, `bios/pcsx2/bios/`). */
const MAX_DEPTH = 2;
/** The most files looked at in one folder walk. */
const MAX_FILES = 2000;

/**
 * @param {string} dir
 * @returns {Array<{ file: string, match: { kind: string, system: string, names: string[] } }>}
 */
function scanBiosFolder(dir) {
    const out = [];
    let seen = 0;
    /** @param {string} at @param {number} depth */
    const visit = (at, depth) => {
        let entries;
        try {
            entries = fs.readdirSync(at, { withFileTypes: true });
        } catch (err) {
            return;
        }
        for (const e of entries) {
            if (e.name.startsWith('.') || seen >= MAX_FILES) continue;
            const full = path.join(at, e.name);
            let st;
            try {
                st = fs.statSync(full); // follows a symlink
            } catch (err) {
                continue;
            }
            if (st.isDirectory()) {
                if (depth < MAX_DEPTH) visit(full, depth + 1);
                continue;
            }
            seen += 1;
            const isKey = !!KEY_FILES[e.name.toLowerCase()];
            if (!st.isFile() || (!isKey && !worthHashing(st.size))) continue;
            let content = null;
            if (!isKey) {
                try { content = fs.readFileSync(full); } catch (err) { continue; }
            }
            const match = identifyBiosFile(e.name, content);
            if (match) out.push({ file: full, match });
        }
    };
    visit(dir, 0);
    return out;
}

module.exports = { scanBiosFolder };
