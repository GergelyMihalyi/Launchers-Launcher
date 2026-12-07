// @ts-check
'use strict';

// Recognizing a BIOS / firmware / key file: by MD5 + size against `data/bios-catalog.json` (built from libretro's System.dat by
// tools/build-bios-catalog.js), a PS2 BIOS also by its own ROMVER entry (a console dump missing from the list), a key file by name.
// Pure (the caller reads the file). Background: docs/dev/emu-setup.md#bios-and-keys

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/** @typedef {{ system: string, md5: string, size: number, names: string[] }} BiosEntry */

const CATALOG_PATH = path.join(__dirname, '..', '..', 'data', 'bios-catalog.json');

/** @type {Map<string, BiosEntry> | null} */
let byMd5 = null;

/** The catalog by MD5 (loaded once). @returns {Map<string, BiosEntry>} */
function catalog() {
    if (!byMd5) {
        byMd5 = new Map();
        try {
            const data = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
            for (const f of Array.isArray(data.files) ? data.files : []) {
                if (f && typeof f.md5 === 'string' && Array.isArray(f.names)) byMd5.set(f.md5.toLowerCase(), f);
            }
        } catch (err) { /* no catalog → nothing is recognized by hash */ }
    }
    return byMd5;
}

/** Key files recognized by NAME (they are per-console dumps, no shared hash): file name (lowercase) → system. */
const KEY_FILES = {
    'prod.keys': 'switch',
    'title.keys': 'switch',
    'keys.txt': 'wiiu',
};

/** The largest file worth hashing (the biggest BIOS in the catalog is a few MB). */
const MAX_BIOS_BYTES = 16 * 1024 * 1024;
/** The size of a PS2 BIOS image (the ROMVER fallback only looks at these). */
const PS2_BIOS_BYTES = 4 * 1024 * 1024;

/** @param {Buffer} buf */
function md5Of(buf) {
    return crypto.createHash('md5').update(buf).digest('hex');
}

/**
 * The ROMVER of a PS2 BIOS image (`0200EC20040614` → version 2.00, region E): its ROMDIR starts at a 16-byte record named `RESET`, each
 * record is `name[10] + extinfo u16 + size u32`, the files follow each other from offset 0, 16-byte aligned (PCSX2's `LoadBiosVersion`).
 * @param {Buffer} buf the whole image
 * @returns {{ version: string, region: string } | null}
 */
function ps2RomVer(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 0x1000) return null;
    let p = -1;
    for (let i = 0; i + 16 <= Math.min(buf.length, 0x80000); i += 16) {
        if (buf.toString('latin1', i, i + 6) === 'RESET\0') { p = i; break; }
    }
    if (p < 0) return null;
    let offset = 0;
    for (let n = 0; n < 256 && p + 16 <= buf.length; n += 1, p += 16) {
        const name = buf.toString('latin1', p, p + 10).replace(/\0[\s\S]*$/, '');
        if (!name) break;
        const size = buf.readUInt32LE(p + 12);
        if (name === 'ROMVER') {
            const m = /^(\d{2})(\d{2})([A-Z])[A-Z]\d{8}/.exec(buf.toString('latin1', offset, offset + 14));
            return m ? { version: `${Number(m[1])}.${m[2]}`, region: m[3] } : null;
        }
        offset += (size + 15) & ~15;
    }
    return null;
}

/**
 * What a file is.
 * @param {string} fileName @param {Buffer | null} content the file (null: not read — only the name-based key files can match)
 * @returns {{ kind: 'bios', system: string, names: string[], md5: string } | { kind: 'key', system: string, names: string[] } | null}
 */
function identifyBiosFile(fileName, content) {
    const base = path.basename(String(fileName || ''));
    const keySystem = KEY_FILES[base.toLowerCase()];
    if (keySystem) return { kind: 'key', system: keySystem, names: [base.toLowerCase()] };
    if (!content) return null;
    const md5 = md5Of(content);
    const hit = catalog().get(md5);
    if (hit && hit.size === content.length) return { kind: 'bios', system: hit.system, names: hit.names.slice(), md5 };
    if (content.length === PS2_BIOS_BYTES && ps2RomVer(content)) return { kind: 'bios', system: 'ps2', names: [base], md5 };
    return null;
}

/** @type {Set<number> | null} */
let sizes = null;

/** Is the file worth reading for recognition: its size is one of the catalog's (or a PS2 image's) — a folder full of other files costs no
 * hashing. @param {number} size */
function worthHashing(size) {
    if (!sizes) sizes = new Set([...catalog().values()].map((e) => e.size));
    return Number.isFinite(size) && size > 0 && size <= MAX_BIOS_BYTES && (sizes.has(size) || size === PS2_BIOS_BYTES);
}

module.exports = { identifyBiosFile, ps2RomVer, worthHashing, KEY_FILES, MAX_BIOS_BYTES };
