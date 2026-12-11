// @ts-check
'use strict';

// RetroArch's content database file (`<System>.rdb`, the libretro-db "RARCHDB" format) → its records. Pure, no I/O. Layout: a 16-byte
// header (`RARCHDB` + a padding byte, then the big-endian u64 offset of the metadata map `{ count }`), the records as MessagePack maps one
// after the other, a nil after the last one. Only the MessagePack subset libretro-db writes is understood (nil, bool, ints, str, bin, map,
// array); an unknown type byte or a cut-off file ends the read with the records decoded so far (`complete: false`). String fields stay
// strings; binary fields (`crc`, `md5`, `sha1`, often `serial`) are Buffer VIEWS into the input (no copy). Used by
// lib/games/metadata/retroarch-meta-index.js + rdb-serial-metadata.js. Background: docs/dev/launchers/retroarch.md#details-metadata

const MAGIC = 'RARCHDB';
const HEADER_BYTES = 16;
// Records are flat maps; anything nested deeper is not a libretro-db file.
const MAX_DEPTH = 4;

class RdbFormatError extends Error {}

/**
 * A MessagePack reader over `buf` from `start`.
 * @param {Buffer} buf @param {number} start @param {number} end the first byte NOT to read
 */
function createReader(buf, start, end) {
    let pos = start;
    const need = (n) => {
        if (pos + n > end) throw new RdbFormatError('truncated');
    };
    // Big-endian unsigned of 1..8 bytes (above 2^53 it loses precision — no such value in a database row).
    const uint = (n) => {
        need(n);
        let v = 0;
        for (let i = 0; i < n; i++) v = v * 256 + buf[pos++];
        return v;
    };
    const int = (n) => {
        need(n);
        const v = n === 1 ? buf.readInt8(pos) : n === 2 ? buf.readInt16BE(pos) : n === 4 ? buf.readInt32BE(pos) : Number(buf.readBigInt64BE(pos));
        pos += n;
        return v;
    };
    const bytes = (n) => {
        need(n);
        const b = buf.subarray(pos, pos + n);
        pos += n;
        return b;
    };
    const str = (n) => {
        need(n);
        const s = buf.toString('utf8', pos, pos + n);
        pos += n;
        return s;
    };

    /** @param {number} n @param {number} depth */
    function map(n, depth) {
        if (depth >= MAX_DEPTH) throw new RdbFormatError('nested too deep');
        /** @type {Record<string, any>} */
        const out = {};
        for (let i = 0; i < n; i++) {
            const key = value(depth + 1);
            const v = value(depth + 1);
            // `__proto__` as a plain assignment would replace the object's prototype
            if (typeof key === 'string' && key !== '__proto__') out[key] = v;
        }
        return out;
    }

    /** @param {number} n @param {number} depth */
    function array(n, depth) {
        if (depth >= MAX_DEPTH) throw new RdbFormatError('nested too deep');
        const out = [];
        for (let i = 0; i < n; i++) out.push(value(depth + 1));
        return out;
    }

    /** @param {number} depth @returns {any} */
    function value(depth) {
        need(1);
        const t = buf[pos++];
        if (t <= 0x7f) return t;
        if (t >= 0xe0) return t - 0x100;
        if ((t & 0xf0) === 0x80) return map(t & 0x0f, depth);
        if ((t & 0xf0) === 0x90) return array(t & 0x0f, depth);
        if ((t & 0xe0) === 0xa0) return str(t & 0x1f);
        switch (t) {
            case 0xc0: return null;
            case 0xc2: return false;
            case 0xc3: return true;
            case 0xc4: return bytes(uint(1));
            case 0xc5: return bytes(uint(2));
            case 0xc6: return bytes(uint(4));
            case 0xcc: return uint(1);
            case 0xcd: return uint(2);
            case 0xce: return uint(4);
            case 0xcf: return uint(8);
            case 0xd0: return int(1);
            case 0xd1: return int(2);
            case 0xd2: return int(4);
            case 0xd3: return int(8);
            case 0xd9: return str(uint(1));
            case 0xda: return str(uint(2));
            case 0xdb: return str(uint(4));
            case 0xdc: return array(uint(2), depth);
            case 0xdd: return array(uint(4), depth);
            case 0xde: return map(uint(2), depth);
            case 0xdf: return map(uint(4), depth);
            default: throw new RdbFormatError(`unsupported type 0x${t.toString(16)}`);
        }
    }

    return { value, pos: () => pos };
}

/**
 * The records of a `.rdb` file. Not a RARCHDB buffer → `null`.
 * @param {Buffer} buf
 * @returns {{ records: Record<string, any>[], count: number | null, complete: boolean } | null}
 *   `count` = the file's own record count (its metadata map), `null` if unreadable; `complete` = the records ended with their nil.
 */
function parseRdb(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < HEADER_BYTES || buf.toString('latin1', 0, MAGIC.length) !== MAGIC) return null;
    const metaOffset = Number(buf.readBigUInt64BE(8));
    const metaValid = metaOffset >= HEADER_BYTES && metaOffset < buf.length;
    const reader = createReader(buf, HEADER_BYTES, metaValid ? metaOffset : buf.length);
    /** @type {Record<string, any>[]} */
    const records = [];
    let complete = false;
    try {
        for (;;) {
            const v = reader.value(0);
            if (v === null) {
                complete = true;
                break;
            }
            if (v && typeof v === 'object' && !Array.isArray(v) && !Buffer.isBuffer(v)) records.push(v);
        }
    } catch (err) {
        if (!(err instanceof RdbFormatError) && !(err instanceof RangeError)) throw err;
    }
    let count = null;
    if (metaValid) {
        try {
            const meta = createReader(buf, metaOffset, buf.length).value(0);
            if (meta && Number.isInteger(meta.count)) count = meta.count;
        } catch (err) {
            if (!(err instanceof RdbFormatError) && !(err instanceof RangeError)) throw err;
        }
    }
    return { records, count, complete };
}

/** A binary / string field as an upper-case hex string (`crc` → `AB9DB689`), or `''`. @param {unknown} v */
function rdbHex(v) {
    if (Buffer.isBuffer(v)) return v.toString('hex').toUpperCase();
    return typeof v === 'string' && /^[0-9a-f]+$/i.test(v) ? v.toUpperCase() : '';
}

/** A text field that may be stored as binary (`serial`) as a trimmed string, or `''`. @param {unknown} v */
function rdbText(v) {
    if (Buffer.isBuffer(v)) return v.toString('latin1').replace(/\0+$/, '').trim();
    return typeof v === 'string' ? v.trim() : '';
}

module.exports = { parseRdb, rdbHex, rdbText };
