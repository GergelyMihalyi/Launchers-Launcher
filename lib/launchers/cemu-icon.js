// @ts-check
'use strict';

// A Cemu (Wii U) game's cover: its `meta/iconTex.tga` decoded (a minimal TGA reader — uncompressed truecolor only) and stored as a PNG in
// the launcher's own cover cache (`covers/cemu/<titleId>.png`) — locally, no network. Used by cemu-library.js for every scanned game.
// Details: docs/dev/launchers/cemu.md

const fs = require('fs');
const path = require('path');
const { createCoverStore } = require('./shared/cover-cache.js');
const { encodePng } = require('./shared/png-encode.js');

// Minimal TGA decoder, ONLY enough for the fixed shape of the Wii U icon texture: uncompressed truecolor (image type 2), 24 or 32
// bpp, no colormap. Other TGA variants (RLE-compressed, colormapped etc.) are DELIBERATELY unsupported — returns `null`, the caller
// lists the game without a cover, never throws.
function decodeTga(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 18) return null;
    const idLength = buf[0];
    const colorMapType = buf[1];
    const imageType = buf[2];
    const width = buf.readUInt16LE(12);
    const height = buf.readUInt16LE(14);
    const bpp = buf[16];
    const descriptor = buf[17];
    if (colorMapType !== 0 || imageType !== 2) return null;
    if (bpp !== 24 && bpp !== 32) return null;
    if (width < 1 || height < 1 || width > 1024 || height > 1024) return null; // sanity limit

    const bytesPerPixel = bpp / 8;
    const pixelDataStart = 18 + idLength;
    const rowBytes = width * bytesPerPixel;
    if (buf.length < pixelDataStart + rowBytes * height) return null;

    // Bit 5 of the image descriptor (0x20): 0 = bottom-up row order (the case for Wii U icons), 1 = top-down (PNG row order) —
    // the missing case is flipped here.
    const topDown = (descriptor & 0x20) !== 0;
    const rgba = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
        const srcRow = topDown ? y : (height - 1 - y);
        const srcOff = pixelDataStart + srcRow * rowBytes;
        const dstOff = y * width * 4;
        for (let x = 0; x < width; x++) {
            const s = srcOff + x * bytesPerPixel;
            const d = dstOff + x * 4;
            // TGA truecolor storage order: B, G, R(, A).
            rgba[d] = buf[s + 2];
            rgba[d + 1] = buf[s + 1];
            rgba[d + 2] = buf[s];
            rgba[d + 3] = bytesPerPixel === 4 ? buf[s + 3] : 255;
        }
    }
    return { width, height, pixels: rgba };
}

// PNG encoding lives in `lib/launchers/shared/png-encode.js` (shared with `lib/launchers/melonds-library.js`).
// The shared cover store (lib/launchers/shared/cover-cache.js): `covers.path` / `covers.resolve` (a converted cover on disk only —
// there is nothing to fetch).
const covers = createCoverStore('cemu', 'png');

// By `decodeTga()`'s OWN sanity limit (width/height <= 1024) a VALID uncompressed 32-bit TGA can never be bigger than this — the
// real Wii U icon texture is ~64 KB (128×128×4 bytes + an 18-byte header). An `iconTex.tga` bigger than this is CERTAINLY not a
// valid icon (broken/foreign file, e.g. in a network folder) — rejected WITHOUT reading the whole file synchronously (the melonDS
// lesson: "never read a whole file of unbounded size during a scan").
const MAX_ICON_TGA_BYTES = 18 + 1024 * 1024 * 4;

// `gameDir/meta/iconTex.tga` as PNG bytes, or null (missing / too big / not a valid TGA).
/** @param {string} gameDir */
function iconTexPng(gameDir) {
    const tgaPath = path.join(gameDir, 'meta', 'iconTex.tga');
    // Size check BEFORE reading the whole file — see MAX_ICON_TGA_BYTES above.
    if (fs.statSync(tgaPath).size > MAX_ICON_TGA_BYTES) return null;
    const decoded = decodeTga(fs.readFileSync(tgaPath));
    return decoded ? encodePng(decoded.width, decoded.height, decoded.pixels) : null;
}

// Converts `gameDir/meta/iconTex.tga` (if present) to PNG in the launcher's own cache folder — LOCALLY, without network, so
// (unlike the network `ensure*Covers` of Ryujinx/PCSX2) it is synchronous and runs for EVERY scanned entry, not only for the visible
// recently played / favorite entries — decoding a 128×128 image is cheap. Self-healing (reuses a cache file already on disk), never throws.
/** @param {string} gameDir @param {string | null} titleId */
function ensureCemuCover(gameDir, titleId) {
    return covers.local(titleId, () => iconTexPng(gameDir));
}

module.exports = { decodeTga, ensureCemuCover, MAX_ICON_TGA_BYTES };
