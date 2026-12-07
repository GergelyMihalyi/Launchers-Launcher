// @ts-check
'use strict';

// The `.pbp` package's embedded PARAM.SFO (+ ICON0.PNG) — shared by PPSSPP (PSP games) and DuckStation (PS1 "eboot" packages, e.g.
// PSX2PSP / PSP PS1 Classics). Header: magic `\0PBP` @0, version @4, then 8 LE uint32 section offsets @8 (PARAM.SFO, ICON0.PNG,
// ICON1.PMF, PIC0, PIC1, SND0, DATA.PSP, DATA.PSAR) — a section's length is the next offset minus its own. Only the header and the
// requested sections are read (positional reads — a PS1 package is hundreds of MB, maybe on NFS). Never throws.

const fs = require('fs');
const { parseParamSfo } = require('./param-sfo.js');

const PBP_MAGIC = Buffer.from([0x00, 0x50, 0x42, 0x50]); // "\0PBP"
const PBP_HEADER_SIZE = 40;
const MAX_SFO_SIZE = 65536;
const MAX_ICON_SIZE = 1024 * 1024;

/** @typedef {{ sfo: Object<string, (string|number)>, icon: (Buffer|null) }} DiscMeta */

/** Reads `len` bytes at `pos`, or null when the file is shorter. */
function readAt(fd, pos, len) {
    const buf = Buffer.alloc(len);
    return fs.readSync(fd, buf, 0, len, pos) === len ? buf : null;
}

/**
 * @param {string} filePath
 * @param {{ icon?: boolean }} [opts] `icon: false` → only the PARAM.SFO is read (`icon` is then null)
 * @returns {DiscMeta|null} null: not a PBP / unreadable
 */
function extractPbpMeta(filePath, { icon: withIcon = true } = {}) {
    let fd;
    try {
        fd = fs.openSync(filePath, 'r');
    } catch (err) {
        return null;
    }
    try {
        const header = readAt(fd, 0, PBP_HEADER_SIZE);
        if (!header || !header.subarray(0, 4).equals(PBP_MAGIC)) return null;
        const offsets = [];
        for (let i = 0; i < 8; i++) offsets.push(header.readUInt32LE(8 + i * 4));
        const sfoLen = offsets[1] - offsets[0];
        const iconLen = offsets[2] - offsets[1];
        const sfoBuf = sfoLen > 0 && sfoLen <= MAX_SFO_SIZE ? readAt(fd, offsets[0], sfoLen) : null;
        const iconBuf = withIcon && iconLen > 0 && iconLen <= MAX_ICON_SIZE ? readAt(fd, offsets[1], iconLen) : null;
        return { sfo: sfoBuf ? parseParamSfo(sfoBuf) : {}, icon: iconBuf };
    } catch (err) {
        return null;
    } finally {
        try { fs.closeSync(fd); } catch (err) { /* already closed/broken */ }
    }
}

module.exports = { extractPbpMeta, PBP_MAGIC, MAX_SFO_SIZE, MAX_ICON_SIZE };
