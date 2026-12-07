// @ts-check
'use strict';

// A compressed ISO (`.cso` = CISO v0–v2, `.zso` = ZISO) as a logical byte reader for the ISO9660 walk (iso9660.js) — shared by PPSSPP
// (PSP `.cso`) and PCSX2 (PS2 `.cso`/`.zso`). Only the blocks a read touches are decoded, and only their two index entries are read
// (a PS2 DVD has millions of blocks). Never throws. Background: docs/dev/launchers/README.md#compressed-iso-cso--zso
//
// Header (24 bytes): magic "CISO"/"ZISO", header_size u32, total_bytes u64, block_size u32, version u8, index_shift u8, 2 reserved.
// Then a `(blocks + 1) × u32` index — at 24, or at header_size from CISO v2 on: the low 31 bits `<< index_shift` = the block's
// offset in the file, its stored size = the next entry's offset − its own. Bit 31 and the codec, per format (PPSSPP's / PCSX2's
// readers):
// - CISO v0/v1: bit 31 = stored uncompressed, else raw deflate (no zlib header — `inflateRawSync`);
// - CISO v2 (maxcso): a block stored at ≥ block_size bytes is uncompressed, else bit 31 = LZ4, clear = raw deflate;
// - ZISO v0/v1: bit 31 = stored uncompressed, else an LZ4 block.

const fs = require('fs');
const zlib = require('zlib');
const { decodeLz4Block } = require('./lz4-block.js');

const CSO_HEADER_SIZE = 24;
const MAX_BLOCK_SIZE = 1024 * 1024; // sanity limit against a broken header
const MAX_BLOCKS = 2 ** 26; // 64 Mi blocks — a dual-layer DVD at 2 KiB blocks is ~4.2 Mi
const HIGH_BIT = 0x80000000;

/**
 * @typedef {{ format: 'CISO'|'ZISO', version: number, blockSize: number, numBlocks: number, shift: number, indexStart: number }} CsoHeader
 */

/**
 * The header of a CSO / ZSO, `null` if `fd` is not one (or a broken / unsupported one: CISO > v2, ZISO > v1).
 * @param {number} fd
 * @returns {CsoHeader|null}
 */
function readCsoHeader(fd) {
    const h = readAt(fd, 0, CSO_HEADER_SIZE);
    if (!h) return null;
    const magic = h.toString('latin1', 0, 4);
    if (magic !== 'CISO' && magic !== 'ZISO') return null;
    const headerSize = h.readUInt32LE(4);
    const totalBytes = h.readBigUInt64LE(8);
    const blockSize = h.readUInt32LE(16);
    const version = h.readUInt8(20);
    const shift = h.readUInt8(21);
    if (version > (magic === 'CISO' ? 2 : 1) || shift > 31) return null;
    if (!blockSize || blockSize > MAX_BLOCK_SIZE) return null;
    const bs = BigInt(blockSize);
    const blocks = totalBytes / bs + (totalBytes % bs ? 1n : 0n);
    if (blocks < 1n || blocks > BigInt(MAX_BLOCKS)) return null;
    const indexStart = magic === 'CISO' && version >= 2 ? headerSize : CSO_HEADER_SIZE;
    if (indexStart < CSO_HEADER_SIZE) return null;
    return { format: magic, version, blockSize, numBlocks: Number(blocks), shift, indexStart };
}

/** @returns {Buffer|null} */
function readAt(fd, position, length) {
    const buf = Buffer.alloc(length);
    let n;
    try {
        n = fs.readSync(fd, buf, 0, length, position);
    } catch (err) {
        return null;
    }
    return n === length ? buf : null;
}

/**
 * One decoded block (`block_size` bytes; the last one may be shorter), `null` if it cannot be read / decoded.
 * @param {number} fd
 * @param {CsoHeader} header
 * @param {number} blockIndex
 * @returns {Buffer|null}
 */
function readCsoBlock(fd, header, blockIndex) {
    const { format, version, blockSize, numBlocks, shift, indexStart } = header;
    if (blockIndex < 0 || blockIndex >= numBlocks) return null;
    const entries = readAt(fd, indexStart + blockIndex * 4, 8);
    if (!entries) return null;
    const entry = entries.readUInt32LE(0);
    const scale = 2 ** shift;
    const start = (entry & ~HIGH_BIT) * scale;
    const storedLen = (entries.readUInt32LE(4) & ~HIGH_BIT) * scale - start;
    if (!(storedLen > 0) || storedLen > blockSize * 2 + 4096) return null; // sanity limit
    const stored = readAt(fd, start, storedLen);
    if (!stored) return null;
    const flagged = (entry & HIGH_BIT) !== 0;
    const v2 = format === 'CISO' && version >= 2;
    if (v2 ? storedLen >= blockSize : flagged) return stored.subarray(0, blockSize);
    if (format === 'ZISO' || (v2 && flagged)) return decodeLz4Block(stored, blockSize);
    try {
        return zlib.inflateRawSync(stored, { maxOutputLength: blockSize });
    } catch (err) {
        return null;
    }
}

/**
 * A `reader(offset, length) → Buffer|null` over the decoded content, with a per-reader block cache (the PVD / directory / file reads
 * of one walk may share a block — it is decoded once).
 * @param {number} fd
 * @param {CsoHeader} header
 */
function csoByteReader(fd, header) {
    /** @type {Map<number, Buffer|null>} */
    const cache = new Map();
    return (offset, length) => {
        const out = Buffer.alloc(length);
        let filled = 0;
        while (filled < length) {
            const absOffset = offset + filled;
            const blockIndex = Math.floor(absOffset / header.blockSize);
            const blockOffset = absOffset % header.blockSize;
            let block = cache.get(blockIndex);
            if (block === undefined) {
                block = readCsoBlock(fd, header, blockIndex);
                cache.set(blockIndex, block);
            }
            if (!block) return null;
            const take = Math.min(block.length - blockOffset, length - filled);
            if (take <= 0) return null;
            block.copy(out, filled, blockOffset, blockOffset + take);
            filled += take;
        }
        return out;
    };
}

module.exports = { readCsoHeader, readCsoBlock, csoByteReader };
