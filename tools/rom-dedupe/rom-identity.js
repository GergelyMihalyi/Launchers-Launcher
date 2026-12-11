'use strict';

// The on-disk content identity of a ROM file for tools/rom-dedupe: a zip → its members' stored CRC-32 + size (only the Central Directory
// is read, positionally), any other file → its own CRC-32 + size (streamed). Equal `signature` = the same content, a zip with ONE member
// and the bare ROM included. `whole`: the zip's own CRC-32 too (member `''`) — RetroArch's CRC of an entry WITHOUT `#member` (MAME sets) is
// the whole file's, and then only a byte-identical zip is the same. 7z / ZIP64 / unreadable → `{ ok: false }`.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { listZipEntriesFromFile } = require('../../lib/launchers/shared/zip-reader.js');

// Archives RetroArch opens but this tool cannot list.
const UNSUPPORTED_ARCHIVES = new Set(['.7z', '.apk', '.rar']);

const hex = (n) => (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

/** @param {Map<string, { crc: string, size: number }>} members */
const signatureOf = (members) => [...members.values()].map((m) => `${m.crc}:${m.size}`).sort().join(',');

/** @param {string} file */
async function crc32OfFile(file) {
    let crc = 0;
    for await (const chunk of fs.createReadStream(file, { highWaterMark: 1 << 20 })) crc = zlib.crc32(chunk, crc);
    return crc;
}

/**
 * @param {string} file
 * @param {{ whole?: boolean }} [opts]
 * @returns {Promise<import('./dedupe-plan.js').Identity>}
 */
async function fileIdentity(file, { whole = false } = {}) {
    let stat;
    try {
        stat = fs.statSync(file);
    } catch (err) {
        return { ok: false, why: err && err.code === 'ENOENT' ? 'missing' : 'unreadable' };
    }
    if (!stat.isFile()) return { ok: false, why: 'unreadable' };
    const ext = path.extname(file).toLowerCase();
    if (UNSUPPORTED_ARCHIVES.has(ext)) return { ok: false, why: 'unsupported' };
    const members = new Map();
    const isZip = ext === '.zip';
    if (isZip) {
        // An empty list = not a zip we can read (ZIP64 / broken): never guess.
        for (const e of listZipEntriesFromFile(file)) {
            if (!e.name.endsWith('/')) members.set(e.name, { crc: hex(e.crc32), size: e.uncompressedSize });
        }
        if (!members.size) return { ok: false, why: 'unsupported' };
    }
    if (!isZip || whole) {
        try {
            members.set('', { crc: hex(await crc32OfFile(file)), size: stat.size });
        } catch (err) {
            return { ok: false, why: 'unreadable' };
        }
    }
    const own = members.get('');
    const signature = isZip && own ? `zip ${own.crc}:${own.size}` : signatureOf(members);
    return { ok: true, signature, size: stat.size, members, inode: `${stat.dev}:${stat.ino}` };
}

module.exports = { fileIdentity, signatureOf };
