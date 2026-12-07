// @ts-check
'use strict';

// The Game ID + title of a GC/Wii disc image for Dolphin's scan (dolphin-library.js): the native disc header, found per container
// format (`DISC_META_READERS`). Positional reads only — never the whole image (GBs, maybe on NFS). Never throws.
// Offsets verified on real files: docs/dev/launchers/dolphin.md

const fs = require('fs');
const zlib = require('zlib');

// The native header of a GC/Wii disc: Game ID 6 bytes @0, Wii magic @0x18, GC magic @0x1c, title (max 64 bytes, null-terminated
// ASCII) @0x20. `null` if neither magic matches (not a real GC/Wii disc header — e.g. a Wii U dump).
const DISC_HEADER_SIZE = 0x60;
const WII_MAGIC = 0x5d1c9ea3;
const GC_MAGIC = 0xc2339f3d;

function parseDiscHeader(buf) {
    if (!buf || buf.length < DISC_HEADER_SIZE) return null;
    const wiiMagic = buf.readUInt32BE(0x18);
    const gcMagic = buf.readUInt32BE(0x1c);
    if (wiiMagic !== WII_MAGIC && gcMagic !== GC_MAGIC) return null;
    const gameId = buf.toString('ascii', 0, 6).trim();
    if (!gameId) return null;
    const titleRaw = buf.toString('ascii', 0x20, 0x20 + 64);
    const nul = titleRaw.indexOf('\0');
    const title = (nul >= 0 ? titleRaw.slice(0, nul) : titleRaw).trim();
    return { gameId: gameId.toUpperCase(), title: title || null, isWii: wiiMagic === WII_MAGIC };
}

function readAt(fd, length, position) {
    const buf = Buffer.alloc(length);
    let n;
    try {
        n = fs.readSync(fd, buf, 0, length, position);
    } catch (err) {
        return null;
    }
    return n === length ? buf : null;
}

// Opens `filePath` read-only, runs `read(fd)`, always closes; `null` if the file cannot be opened.
function withFd(filePath, read) {
    let fd;
    try {
        fd = fs.openSync(filePath, 'r');
    } catch (err) {
        return null;
    }
    try {
        return read(fd);
    } finally {
        try { fs.closeSync(fd); } catch (err) { /* already closed */ }
    }
}

// Raw `.iso`/`.gcm`: the disc header is at the start of the file.
function extractIsoDiscMeta(filePath) {
    return withFd(filePath, (fd) => {
        const buf = readAt(fd, DISC_HEADER_SIZE, 0);
        return buf ? parseDiscHeader(buf) : null;
    });
}

// `.wbfs`: AFTER the WBFS header (`WBFS` magic @0, `hd_sec_sz_s` exponent @8), the first disc's native header starts at exactly
// `2^hd_sec_sz_s` bytes.
function extractWbfsDiscMeta(filePath) {
    return withFd(filePath, (fd) => {
        const head = readAt(fd, 12, 0);
        if (!head || head.toString('ascii', 0, 4) !== 'WBFS') return null;
        const hdSectorSize = 1 << head.readUInt8(8);
        if (!Number.isFinite(hdSectorSize) || hdSectorSize < 256 || hdSectorSize > 1 << 20) return null; // sanity
        const buf = readAt(fd, DISC_HEADER_SIZE, hdSectorSize);
        return buf ? parseDiscHeader(buf) : null;
    });
}

// `.rvz`/`.wia` (Dolphin's own compressed containers): header 1 is 0x48 bytes (magic `RVZ\x01`/`WIA\x01` @0), then header 2,
// whose `disc_header[0x80]` @0x10 holds the disc's first 0x80 bytes UNCOMPRESSED — so the native header starts at 0x58.
const WIA_MAGICS = new Set(['RVZ\x01', 'WIA\x01']);
const WIA_DISC_HEADER_OFFSET = 0x48 + 0x10;

function extractWiaDiscMeta(filePath) {
    return withFd(filePath, (fd) => {
        const buf = readAt(fd, WIA_DISC_HEADER_OFFSET + DISC_HEADER_SIZE, 0);
        if (!buf || !WIA_MAGICS.has(buf.toString('latin1', 0, 4))) return null;
        return parseDiscHeader(buf.subarray(WIA_DISC_HEADER_OFFSET));
    });
}

// `.gcz` (Dolphin's older zlib container, `CompressedBlob`): a 32-byte little-endian header — magic 0xB10BC001 @0, data_size u64 @16,
// block_size u32 @24, num_blocks u32 @28 — then `num_blocks` u64 block pointers, `num_blocks` u32 hashes, and the blocks from
// `32 + num_blocks × 12` on. A pointer's top bit = stored uncompressed, else zlib WITH its header (`inflateSync`); a block's stored size
// = the next pointer − its own. Block 0 holds the disc header.
const GCZ_MAGIC = 0xb10bc001;
const GCZ_HEADER_SIZE = 32;
const GCZ_MAX_BLOCK_SIZE = 64 * 1024 * 1024; // sanity limit (Dolphin writes 16–128 KiB … a few MiB)
const GCZ_UNCOMPRESSED = 1n << 63n;

function extractGczDiscMeta(filePath) {
    return withFd(filePath, (fd) => {
        const head = readAt(fd, GCZ_HEADER_SIZE + 16, 0); // the header + the first two block pointers
        if (!head || head.readUInt32LE(0) !== GCZ_MAGIC) return null;
        const blockSize = head.readUInt32LE(24);
        const numBlocks = head.readUInt32LE(28);
        if (blockSize < DISC_HEADER_SIZE || blockSize > GCZ_MAX_BLOCK_SIZE || numBlocks < 1) return null;
        const first = head.readBigUInt64LE(GCZ_HEADER_SIZE);
        // a one-block image: block 0 runs to the end of the compressed data (compressed_data_size u64 @8)
        const next = numBlocks > 1 ? head.readBigUInt64LE(GCZ_HEADER_SIZE + 8) & ~GCZ_UNCOMPRESSED : head.readBigUInt64LE(8);
        const start = first & ~GCZ_UNCOMPRESSED;
        const storedLen = Number(next - start);
        if (!(storedLen > 0) || storedLen > blockSize * 2) return null;
        const stored = readAt(fd, storedLen, GCZ_HEADER_SIZE + numBlocks * 12 + Number(start));
        if (!stored) return null;
        let block = stored;
        if (!(first & GCZ_UNCOMPRESSED)) {
            try {
                block = zlib.inflateSync(stored, { maxOutputLength: blockSize });
            } catch (err) {
                return null;
            }
        }
        return parseDiscHeader(block.subarray(0, DISC_HEADER_SIZE));
    });
}

// `.ciso` (the GC/Wii "compact ISO" of WiiFlow / USB loaders — NOT the PSP's CSO): a 0x8000-byte header — magic `CISO` @0, block_size
// u32 LE @4, then a block map (1 byte per block, 1 = present) — and the present blocks in order after it. Block 0 is always present on a
// real disc, so the disc header is at 0x8000.
const DOLPHIN_CISO_HEADER_SIZE = 0x8000;

function extractCisoDiscMeta(filePath) {
    return withFd(filePath, (fd) => {
        const head = readAt(fd, 9, 0);
        if (!head || head.toString('latin1', 0, 4) !== 'CISO' || head[8] !== 1) return null;
        const buf = readAt(fd, DISC_HEADER_SIZE, DOLPHIN_CISO_HEADER_SIZE);
        return buf ? parseDiscHeader(buf) : null;
    });
}

// Extension → header reader. An extension missing here (`.wad`, a WiiWare / channel package) gets a file-name title only.
const DISC_META_READERS = {
    '.iso': extractIsoDiscMeta,
    '.gcm': extractIsoDiscMeta,
    '.wbfs': extractWbfsDiscMeta,
    '.rvz': extractWiaDiscMeta,
    '.wia': extractWiaDiscMeta,
    '.gcz': extractGczDiscMeta,
    '.ciso': extractCisoDiscMeta,
};

/** @returns {{ gameId: string, title: string|null, isWii: boolean } | null} */
function extractDiscMeta(filePath, ext) {
    const reader = DISC_META_READERS[ext];
    return reader ? reader(filePath) : null;
}

module.exports = {
    DISC_META_READERS,
    parseDiscHeader,
    extractIsoDiscMeta,
    extractWbfsDiscMeta,
    extractWiaDiscMeta,
    extractGczDiscMeta,
    extractCisoDiscMeta,
    extractDiscMeta,
};
