// @ts-check
'use strict';

// A disc image file as the logical-sector byte reader of the ISO9660 walk (iso9660.js): a CSO / ZSO by its magic (cso-reader.js), any
// other image by the sector geometry its Primary Volume Descriptor turns up in. Shared by DuckStation (PS1) and PCSX2 (PS2). Positional
// reads only, never the whole image (hundreds of MB to GBs, maybe on NFS). Never throws. Background:
// docs/dev/launchers/README.md#disc-image-geometry
//
// The PVD is logical sector 16 and starts `\x01CD001`; where it is in the file gives the geometry — the file position of logical sector
// L's 2048 data bytes is `lead + L × sectorSize + dataOffset`. The candidates are the layouts PCSX2's and DuckStation's own readers probe:
// plain 2048 (`.iso`, most `.mdf`), raw 2352 Mode 2 Form 1 (a PS1 / PS2-CD `.bin`, data after the 24-byte sync + header + subheader) and
// Mode 1 (16), 2336 (Mode 2 without sync + header), 2448 (raw + 96 bytes of subchannel, an Alcohol `.mdf`), and a Nero `.nrg`'s 150
// sector lead-in (PCSX2 assumes 150 × 2048 bytes for every sector size — both readings are tried).

const fs = require('fs');
const { SECTOR_SIZE } = require('./iso9660.js');
const { readCsoHeader, csoByteReader } = require('./cso-reader.js');

const NERO_LEAD_IN_SECTORS = 150;

/** @typedef {{ sectorSize: number, dataOffset: number, lead: number }} SectorGeometry */
/** @typedef {(offset: number, length: number) => Buffer|null} ByteReader */

/** @type {Array<Omit<SectorGeometry, 'lead'>>} */
const SECTOR_LAYOUTS = [
    { sectorSize: 2048, dataOffset: 0 },
    { sectorSize: 2352, dataOffset: 24 },
    { sectorSize: 2352, dataOffset: 16 },
    { sectorSize: 2336, dataOffset: 8 },
    { sectorSize: 2448, dataOffset: 24 },
    { sectorSize: 2448, dataOffset: 16 },
];

/** @type {SectorGeometry[]} */
const GEOMETRY_CANDIDATES = [
    ...SECTOR_LAYOUTS.map((l) => ({ ...l, lead: 0 })),
    ...SECTOR_LAYOUTS.map((l) => ({ ...l, lead: NERO_LEAD_IN_SECTORS * SECTOR_SIZE })),
    ...SECTOR_LAYOUTS.filter((l) => l.sectorSize !== SECTOR_SIZE).map((l) => ({ ...l, lead: NERO_LEAD_IN_SECTORS * l.sectorSize })),
];

/**
 * The geometry whose logical sector 16 starts with the PVD magic; `null` if none does (not an ISO9660 image — e.g. a `.chd`).
 * @param {number} fd
 * @returns {SectorGeometry|null}
 */
function detectSectorGeometry(fd) {
    const buf = Buffer.alloc(6);
    for (const geo of GEOMETRY_CANDIDATES) {
        let n;
        try {
            n = fs.readSync(fd, buf, 0, buf.length, geo.lead + 16 * geo.sectorSize + geo.dataOffset);
        } catch (err) {
            continue;
        }
        if (n === 6 && buf[0] === 1 && buf.toString('ascii', 1, 6) === 'CD001') return geo;
    }
    return null;
}

/**
 * A reader of the logical content. The ISO9660 walk always asks from a sector boundary; in a raw geometry the 2048 data bytes of
 * consecutive sectors are not contiguous in the file, so it reads sector by sector. `null` on a short / failed read.
 * @param {number} fd
 * @param {SectorGeometry} geo
 * @returns {ByteReader}
 */
function sectorReader(fd, geo) {
    return (offset, length) => {
        const out = Buffer.alloc(length);
        let filled = 0;
        while (filled < length) {
            const logical = offset + filled;
            const inSector = logical % SECTOR_SIZE;
            const take = geo.sectorSize === SECTOR_SIZE ? length - filled : Math.min(SECTOR_SIZE - inSector, length - filled);
            const position = geo.lead + Math.floor(logical / SECTOR_SIZE) * geo.sectorSize + geo.dataOffset + inSector;
            let n;
            try {
                n = fs.readSync(fd, out, filled, take, position);
            } catch (err) {
                return null;
            }
            if (n !== take) return null;
            filled += take;
        }
        return out;
    };
}

/**
 * Opens `filePath`, hands its logical reader to `read`, always closes. `null` if the file cannot be opened, is neither a CSO / ZSO nor
 * an ISO9660 image in a known geometry, or `read` throws.
 * @template T
 * @param {string} filePath
 * @param {(reader: ByteReader) => T} read
 * @returns {T|null}
 */
function withDiscImageReader(filePath, read) {
    let fd;
    try {
        fd = fs.openSync(filePath, 'r');
    } catch (err) {
        return null;
    }
    try {
        const cso = readCsoHeader(fd);
        if (cso) return read(csoByteReader(fd, cso));
        const geo = detectSectorGeometry(fd);
        return geo ? read(sectorReader(fd, geo)) : null;
    } catch (err) {
        return null;
    } finally {
        try { fs.closeSync(fd); } catch (err) { /* already closed */ }
    }
}

module.exports = { GEOMETRY_CANDIDATES, detectSectorGeometry, sectorReader, withDiscImageReader };
