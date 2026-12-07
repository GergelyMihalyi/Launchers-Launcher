// @ts-check
'use strict';

// A minimal zip writer for the bug-report package (no zip library in the repo): deflate entries, UTF-8 names, `-rw-r--r--` files,
// one central directory. No ZIP64 — a package is a few MB (the logs are tail-capped). Read back in the tests with the scanners' own
// `lib/launchers/shared/zip-reader.js`.

const zlib = require('zlib');
const { promisify } = require('util');

const deflateRaw = promisify(zlib.deflateRaw);

const VERSION_NEEDED = 20; // 2.0: deflate
const MADE_BY_UNIX = (3 << 8) | VERSION_NEEDED; // the upper byte 3 = Unix → the external attributes carry the file mode
const FLAG_UTF8_NAMES = 0x0800;
const METHOD_DEFLATE = 8;
const FILE_MODE = 0o100644;

/** The MS-DOS date/time of the entries (local time, 2-second resolution). @param {Date} d */
function dosDateTime(d) {
    const year = Math.max(1980, d.getFullYear());
    return {
        time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
        date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    };
}

/**
 * @param {Array<{ name: string, data: string | Buffer }>} entries
 * @param {{ now?: Date }} [opts]
 * @returns {Promise<Buffer>}
 */
async function buildZip(entries, { now = new Date() } = {}) {
    const { time, date } = dosDateTime(now);
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const { name, data } of entries) {
        const raw = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
        const packed = await deflateRaw(raw);
        const nameBuf = Buffer.from(name, 'utf8');
        const crc = zlib.crc32(raw);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(VERSION_NEEDED, 4);
        local.writeUInt16LE(FLAG_UTF8_NAMES, 6);
        local.writeUInt16LE(METHOD_DEFLATE, 8);
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(date, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(packed.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        locals.push(local, nameBuf, packed);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(MADE_BY_UNIX, 4);
        central.writeUInt16LE(VERSION_NEEDED, 6);
        central.writeUInt16LE(FLAG_UTF8_NAMES, 8);
        central.writeUInt16LE(METHOD_DEFLATE, 10);
        central.writeUInt16LE(time, 12);
        central.writeUInt16LE(date, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(packed.length, 20);
        central.writeUInt32LE(raw.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        // extra length, comment length, disk number, internal attributes: 0
        central.writeUInt32LE((FILE_MODE << 16) >>> 0, 38);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, nameBuf);

        offset += local.length + nameBuf.length + packed.length;
    }
    const cd = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(cd.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, end]);
}

module.exports = { buildZip, dosDateTime };
