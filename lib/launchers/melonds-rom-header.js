// @ts-check
'use strict';

// The NDS/DSi ROM header reader of the melonDS library (WITHOUT crypto, per the GBATEK spec): the gamecode, the English title and the
// 32×32 icon — from a buffer, a plain file (positioned reads) or a zip entry (growing prefixes). ⚠️ NEVER read a whole file here (on NFS
// it froze the main process for minutes). Header offsets and the freeze story: docs/dev/launchers/melonds.md

const fs = require('fs');
const zipReader = require('./shared/zip-reader.js');

const HEADER_SIZE = 0x70;
const ICON_BITMAP_OFFSET = 0x20;
const ICON_BITMAP_SIZE = 0x200;
const ICON_PALETTE_OFFSET = 0x220;
const ICON_PALETTE_SIZE = 0x20;
const TITLE_ENGLISH_OFFSET = 0x340;
const TITLE_FIELD_SIZE = 0x100;
const MAX_ICON_BLOCK_READ = 0x340 + TITLE_FIELD_SIZE; // enough for the icon + the English title

/** @typedef {{ title: (string|null), gamecode: (string|null), iconOffset: number }} NdsHeader */

/**
 * @param {Buffer} buf header buffer at least `HEADER_SIZE` long
 * @returns {NdsHeader|null}
 */
function parseNdsHeader(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < HEADER_SIZE) return null;
    const titleRaw = buf.toString('ascii', 0, 12);
    const nul = titleRaw.indexOf('\0');
    const title = (nul >= 0 ? titleRaw.slice(0, nul) : titleRaw).trim();
    const gamecodeRaw = buf.toString('ascii', 0x0c, 0x10);
    const gcNul = gamecodeRaw.indexOf('\0');
    const gamecode = (gcNul >= 0 ? gamecodeRaw.slice(0, gcNul) : gamecodeRaw).trim();
    const iconOffset = buf.readUInt32LE(0x68);
    if (!iconOffset || iconOffset >= 0x10000000) return null; // sanity — cannot be at the start of the file / unrealistically far
    return { title: title || null, gamecode: gamecode || null, iconOffset };
}

// The `<longname>`-like, often MULTI-LINE English title: the banner convention is title / publisher (2 lines) or title / subtitle /
// publisher (3 lines) → the LAST line (publisher) is dropped, the rest joined with spaces ("DRAGON BALL Z\nSUPER SONIC WARRIORS 2\nATARI"
// → "DRAGON BALL Z SUPER SONIC WARRIORS 2" — the first line alone made "NARUTO" ×5 out of five games). A 1-line title stays as it is.
function cleanNdsTitle(raw) {
    const lines = String(raw == null ? '' : raw).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    return (lines.length > 1 ? lines.slice(0, -1) : lines).join(' ');
}

function decodeUtf16leZ(buf) {
    let end = buf.length;
    for (let i = 0; i + 1 < buf.length; i += 2) {
        if (buf[i] === 0 && buf[i + 1] === 0) { end = i; break; }
    }
    return buf.toString('utf16le', 0, end);
}

// The 16-color BGR555 palette -> RGB (index 0 = transparent, GBATEK convention).
function decodeNdsPalette(paletteBuf) {
    const colors = [];
    for (let i = 0; i < 16; i++) {
        const c = paletteBuf.readUInt16LE(i * 2);
        colors.push([
            Math.round((c & 0x1f) * 255 / 31),
            Math.round(((c >> 5) & 0x1f) * 255 / 31),
            Math.round(((c >> 10) & 0x1f) * 255 / 31),
        ]);
    }
    return colors;
}

// The 32×32 icon bitmap of 4×4 tiles (8×8, 4bpp) -> RGBA32 (verified on a live ROM by hexdump and visually).
function decodeNdsIcon(bitmapBuf, paletteBuf) {
    if (!Buffer.isBuffer(bitmapBuf) || bitmapBuf.length < ICON_BITMAP_SIZE) return null;
    if (!Buffer.isBuffer(paletteBuf) || paletteBuf.length < ICON_PALETTE_SIZE) return null;
    const colors = decodeNdsPalette(paletteBuf);
    const size = 32;
    const rgba = Buffer.alloc(size * size * 4);
    let pos = 0;
    for (let ty = 0; ty < 4; ty++) {
        for (let tx = 0; tx < 4; tx++) {
            for (let py = 0; py < 8; py++) {
                for (let px = 0; px < 8; px += 2) {
                    const byte = bitmapBuf[pos++];
                    const pair = [[px, byte & 0x0f], [px + 1, (byte >> 4) & 0x0f]];
                    for (const [dx, idx] of pair) {
                        const x = tx * 8 + dx;
                        const y = ty * 8 + py;
                        const d = (y * size + x) * 4;
                        const [r, g, b] = colors[idx];
                        rgba[d] = r; rgba[d + 1] = g; rgba[d + 2] = b;
                        rgba[d + 3] = idx === 0 ? 0 : 255;
                    }
                }
            }
        }
    }
    return { width: size, height: size, pixels: rgba };
}

/** @typedef {{ header: NdsHeader, icon: ({width:number,height:number,pixels:Buffer}|null), title: (string|null) }} NdsMeta */

/**
 * Extracts the header + icon + English title from an NDS/DSi ROM buffer already in memory
 * (the whole file for a plain file, the unpacked content for a zip archive).
 * @param {Buffer} buf
 * @returns {NdsMeta|null}
 */
function extractNdsMetaFromBuffer(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < HEADER_SIZE) return null;
    const header = parseNdsHeader(buf);
    if (!header) return null;
    const blockEnd = header.iconOffset + MAX_ICON_BLOCK_READ;
    if (blockEnd > buf.length) return { header, icon: null, title: null };
    const bitmap = buf.subarray(header.iconOffset + ICON_BITMAP_OFFSET, header.iconOffset + ICON_BITMAP_OFFSET + ICON_BITMAP_SIZE);
    const palette = buf.subarray(header.iconOffset + ICON_PALETTE_OFFSET, header.iconOffset + ICON_PALETTE_OFFSET + ICON_PALETTE_SIZE);
    const icon = decodeNdsIcon(bitmap, palette);
    const titleBuf = buf.subarray(header.iconOffset + TITLE_ENGLISH_OFFSET, header.iconOffset + TITLE_ENGLISH_OFFSET + TITLE_FIELD_SIZE);
    const title = cleanNdsTitle(decodeUtf16leZ(titleBuf)) || null;
    return { header, icon, title };
}

// Header+icon+title of a plain `.nds`/`.dsi`/`.srl` file (positioned read — the header block with the icon offset is only a
// few KB, the WHOLE ROM is not needed).
function extractNdsMetaFromFile(filePath) {
    let fd;
    try {
        fd = fs.openSync(filePath, 'r');
    } catch (err) {
        return null;
    }
    try {
        const headerBuf = Buffer.alloc(HEADER_SIZE);
        if (fs.readSync(fd, headerBuf, 0, HEADER_SIZE, 0) !== HEADER_SIZE) return null;
        const header = parseNdsHeader(headerBuf);
        if (!header) return null;
        const blockLen = MAX_ICON_BLOCK_READ;
        const blockBuf = Buffer.alloc(blockLen);
        let n;
        try {
            n = fs.readSync(fd, blockBuf, 0, blockLen, header.iconOffset);
        } catch (err) {
            return { header, icon: null, title: null };
        }
        if (n !== blockLen) return { header, icon: null, title: null };
        const bitmap = blockBuf.subarray(ICON_BITMAP_OFFSET, ICON_BITMAP_OFFSET + ICON_BITMAP_SIZE);
        const palette = blockBuf.subarray(ICON_PALETTE_OFFSET, ICON_PALETTE_OFFSET + ICON_PALETTE_SIZE);
        const icon = decodeNdsIcon(bitmap, palette);
        const titleBuf = blockBuf.subarray(TITLE_ENGLISH_OFFSET, TITLE_ENGLISH_OFFSET + TITLE_FIELD_SIZE);
        const title = cleanNdsTitle(decodeUtf16leZ(titleBuf)) || null;
        return { header, icon, title };
    } catch (err) {
        return null;
    } finally {
        try { fs.closeSync(fd); } catch (err) { /* already closed/broken */ }
    }
}

// Header+icon+title of a ROM inside a zip archive — does NOT unpack the WHOLE entry: the shared `readZipEntryPrefixes` yields
// GROWING prefixes (the GBATEK header+icon block is in the first few, typically <64 KB of the ROM); once a prefix yields the full
// header+icon (`icon` too), it stops, otherwise tries a bigger one.
function extractNdsMetaFromZipEntry(zipPath, cdEntry) {
    let meta = null;
    zipReader.readZipEntryPrefixes(zipPath, cdEntry, (decoded) => {
        if (decoded.length < HEADER_SIZE) return false;
        const m = extractNdsMetaFromBuffer(decoded);
        if (m) meta = m;
        return !!(m && m.icon); // there was enough data, no point reading a bigger prefix
    });
    return meta;
}

module.exports = { parseNdsHeader, decodeNdsIcon, extractNdsMetaFromBuffer, extractNdsMetaFromFile, extractNdsMetaFromZipEntry };
