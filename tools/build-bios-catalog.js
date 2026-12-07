#!/usr/bin/env node
'use strict';

// Builds `data/bios-catalog.json` (the BIOS / firmware files the launcher recognizes by MD5 + size, lib/emu-setup/bios-catalog.js) from
// libretro's `System.dat` (clrmamepro format, https://github.com/libretro/libretro-database/blob/master/dat/System.dat). Only hashes
// and file names go into the repo — never a file's content.
//
//   node tools/build-bios-catalog.js <path/to/System.dat>
//
// A new system: one row in SYSTEMS below (its short id + the dat's `comment` name) + rerun + commit the JSON.

const fs = require('fs');
const path = require('path');

// short id (lib/emu-setup/bios-catalog.js `BIOS_TARGETS`) → the dat's system comment
const SYSTEMS = {
    psx: 'Sony - PlayStation',
    ps2: 'Sony - PlayStation 2',
    gb: 'Nintendo - Gameboy',
    gbc: 'Nintendo - Gameboy Color',
    gba: 'Nintendo - Game Boy Advance',
    nds: 'Nintendo - Nintendo DS',
    fds: 'Nintendo - Famicom Disk System',
    segacd: 'Sega - Mega CD - Sega CD',
    saturn: 'Sega - Saturn',
    pcengine: 'NEC - PC Engine - TurboGrafx 16 - SuperGrafx',
};

/** @param {string} text the dat */
function parseSystemDat(text) {
    const bySystem = new Map(Object.values(SYSTEMS).map((name) => [name, []]));
    let current = null;
    for (const line of text.split(/\r?\n/)) {
        const c = /^\s*comment\s+"([^"]*)"/.exec(line);
        if (c) { current = c[1]; continue; }
        const r = /^\s*rom\s*\(\s*name\s+("([^"]+)"|(\S+))\s+size\s+(\d+).*?\bmd5\s+([0-9a-fA-F]{32})/.exec(line);
        if (r && current && bySystem.has(current)) {
            bySystem.get(current).push({ name: r[2] || r[3], size: Number(r[4]), md5: r[5].toLowerCase() });
        }
    }
    const files = [];
    for (const [id, name] of Object.entries(SYSTEMS)) {
        const byMd5 = new Map();
        for (const rom of bySystem.get(name)) {
            const entry = byMd5.get(rom.md5) || { system: id, md5: rom.md5, size: rom.size, names: [] };
            if (!entry.names.includes(rom.name)) entry.names.push(rom.name);
            byMd5.set(rom.md5, entry);
        }
        files.push(...byMd5.values());
    }
    return files;
}

function main() {
    const datPath = process.argv[2];
    if (!datPath) {
        process.stderr.write('usage: node tools/build-bios-catalog.js <System.dat>\n');
        process.exit(2);
    }
    const text = fs.readFileSync(datPath, 'utf8');
    const version = (/^\s*version\s+(\S+)/m.exec(text) || [])[1] || 'unknown';
    const files = parseSystemDat(text);
    const out = {
        source: `libretro-database dat/System.dat ${version}`,
        systems: SYSTEMS,
        files,
    };
    const dest = path.join(__dirname, '..', 'data', 'bios-catalog.json');
    fs.writeFileSync(dest, `${JSON.stringify(out, null, 1)}\n`);
    process.stdout.write(`${files.length} files → ${path.relative(process.cwd(), dest)}\n`);
}

if (require.main === module) main();

module.exports = { parseSystemDat, SYSTEMS };
