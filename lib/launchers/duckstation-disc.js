// @ts-check
'use strict';

// The serial of a PS1 disc image for DuckStation's scan (duckstation-library.js): a real ISO9660 traversal of a raw / plain disc image
// (`SYSTEM.CNF` → the `BOOT` line) and a `.pbp` package's embedded PARAM.SFO (`DISC_ID`); a `.cue` sheet's data file comes from
// lib/launchers/shared/cue-sheet.js. Positional reads only — never the whole image (hundreds of MB, maybe on NFS). Never throws.
// Details: docs/dev/launchers/duckstation.md

const { readRootFile } = require('./shared/iso9660.js');
const { withDiscImageReader } = require('./shared/disc-image-reader.js');
const { extractPbpMeta } = require('./shared/pbp-reader.js');
const { normalizeSerial } = require('./shared/ps-game-db.js');

// `BOOT = cdrom:\SLUS_008.21;1` (PS1) — unlike PS2's `BOOT2 = cdrom0:\...`, `BOOT` (not `BOOT2`) + a `cdrom:` (not
// necessarily `cdrom0:`) prefix; both variants are accepted.
// ⚠️ Found in production (the "Tekken 3" disc): the boot file is NOT always directly in the cdrom root —
// `BOOT = cdrom:\TEKKEN3\SLUS_004.02;1` (the executable is in a subfolder) — hence `(?:[^\;]+\\)*` allows zero or more
// intermediate `<folder>\` segments before the actual `<PREFIX>_<num>.<num>` file name.
const BOOT_RE = /\bBOOT\s*=\s*cdrom0?:\\?(?:[^\\;]+\\)*([A-Za-z0-9]{4})_?(\d{3})\.(\d{2})/;

// The serial comes from the disc's REAL ISO9660 structure (not a text search): PVD (logical sector 16) → root → `SYSTEM.CNF` → its
// `BOOT` line. The image is opened by the shared `withDiscImageReader` (lib/launchers/shared/disc-image-reader.js: plain 2048, raw
// 2352 — the typical `.bin` — and the other sector geometries, found from where the PVD is). A non-ISO9660 container (a `.chd`, a
// compressed PSX2PSP `.pbp`) gives `null`. Why: docs/dev/launchers/duckstation.md
const MAX_SYSTEM_CNF_BYTES = 4096; // sanity limit

function extractSerialFromDisc(filePath) {
    const cnf = withDiscImageReader(filePath, (reader) => readRootFile(reader, 'SYSTEM.CNF;1', MAX_SYSTEM_CNF_BYTES));
    const m = cnf ? BOOT_RE.exec(cnf.toString('ascii')) : null;
    return m ? normalizeSerial(m[1], m[2], m[3]) : null;
}

// A PS1 `.pbp` package: the serial is the embedded PARAM.SFO's `DISC_ID` (`SLUS01017` → `SLUS-01017`, the gamedb's form), the
// `TITLE` the name the package was built with (a fallback when the gamedb has no name). Only the header + PARAM.SFO are read.
const PBP_DISC_ID_RE = /^([A-Za-z]{4})[-_]?(\d{3})\.?(\d{2})$/;

/** @returns {{ serial: string|null, title: string|null }} */
function extractPbpSerial(filePath) {
    const meta = extractPbpMeta(filePath, { icon: false });
    const sfo = meta ? meta.sfo : {};
    const m = PBP_DISC_ID_RE.exec(String(sfo.DISC_ID || '').trim());
    const title = typeof sfo.TITLE === 'string' && sfo.TITLE.trim() ? sfo.TITLE.trim() : null;
    return { serial: m ? normalizeSerial(m[1], m[2], m[3]) : null, title };
}

module.exports = { extractSerialFromDisc, extractPbpSerial };
