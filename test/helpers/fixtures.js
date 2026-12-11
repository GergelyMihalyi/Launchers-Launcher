'use strict';

// Shared, synthetic binary fixture builders for the launcher tests (NOT a test file) — the same
// formats as the shared parsers in `lib/launchers/shared/`.

const zlib = require('zlib');

const ISO_SECTOR = 2048;
const RAW_SECTOR = 2352;
const RAW_DATA_OFFSET = 24; // Mode2/Form1 user-data offset inside a raw CD sector

/**
 * An ISO9660 directory record: recLen(1) … lba@2 (u32LE) … size@10 (u32LE) … flags@25 …
 * nameLen@32 (1) + name@33 (+1 padding byte for an even name length, per the standard).
 */
function isoDirRecord({ name, lba, size, isDir = false }) {
    const nameBuf = Buffer.from(name, 'ascii');
    const recLen = 33 + nameBuf.length + (nameBuf.length % 2 === 0 ? 1 : 0);
    const rec = Buffer.alloc(recLen);
    rec[0] = recLen;
    rec.writeUInt32LE(lba, 2);
    rec.writeUInt32LE(size, 10);
    rec[25] = isDir ? 0x02 : 0x00;
    rec[32] = nameBuf.length;
    nameBuf.copy(rec, 33);
    return rec;
}

/**
 * Minimal, synthetic ISO9660 image from a tree description: `{ NAME: Buffer|string (file) | {…} (folder) }`.
 * Sector 16 is the PVD (`CD001` magic unless `noMagic`), the root directory from sector 17, the other
 * folders/files in order after it, each in its own sector (a folder is max. 1 sector — plenty for tests).
 * File names get a `;1` version suffix, folders do not.
 * `rawSectors: true` → a RAW 2352 bytes/sector (Mode2/Form1) CD image, the user-data part of the
 * logical sector goes to offset `lba*2352+24` (the DuckStation `.bin` branch). Any other geometry:
 * `sectorSize` + `dataOffset` (+ `lead` bytes in front, a Nero `.nrg`'s lead-in) — the
 * lib/launchers/shared/disc-image-reader.js candidates.
 */
function buildFakeIso(tree = {}, {
    noMagic = false, rawSectors = false, sectorSize: wantSize, dataOffset: wantOffset, lead = 0,
} = {}) {
    const placed = new Map(); // lba -> Buffer
    let next = 17;

    function place(node) {
        if (Buffer.isBuffer(node) || typeof node === 'string') {
            const buf = Buffer.isBuffer(node) ? node : Buffer.from(node, 'ascii');
            const lba = next;
            next += Math.max(1, Math.ceil(buf.length / ISO_SECTOR));
            placed.set(lba, buf);
            return { lba, size: buf.length };
        }
        const lba = next;
        next += 1;
        const records = Object.entries(node).map(([name, child]) => {
            const isDir = !Buffer.isBuffer(child) && typeof child !== 'string';
            const { lba: childLba, size } = place(child);
            return isoDirRecord({ name: isDir ? name : `${name};1`, lba: childLba, size, isDir });
        });
        const dirBuf = Buffer.concat(records);
        placed.set(lba, dirBuf);
        return { lba, size: dirBuf.length };
    }

    const root = place(tree);
    const pvd = Buffer.alloc(ISO_SECTOR);
    if (!noMagic) {
        pvd[0] = 1;
        Buffer.from('CD001', 'ascii').copy(pvd, 1);
    }
    pvd.writeUInt32LE(root.lba, 156 + 2);
    pvd.writeUInt32LE(root.size, 156 + 10);
    placed.set(16, pvd);

    const totalSectors = Math.max(next, 20);
    const sectorSize = wantSize || (rawSectors ? RAW_SECTOR : ISO_SECTOR);
    const dataOffset = wantOffset != null ? wantOffset : (rawSectors ? RAW_DATA_OFFSET : 0);
    const out = Buffer.alloc(lead + totalSectors * sectorSize);
    for (const [lba, buf] of placed) {
        // With a raw geometry the logical bytes are NOT contiguous: 2048 bytes per sector.
        for (let i = 0; i * ISO_SECTOR < buf.length; i++) {
            buf.copy(out, lead + (lba + i) * sectorSize + dataOffset, i * ISO_SECTOR, Math.min(buf.length, (i + 1) * ISO_SECTOR));
        }
    }
    return out;
}

/**
 * The `SYSTEM.CNF` boot line of a PS1/PS2 disc from a serial ("SLUS-20409" -> "SLUS_204.09").
 * `ps2` → `BOOT2 = cdrom0:\…` (PCSX2); otherwise `BOOT = cdrom:\…` (PS1, DuckStation), with an optional
 * intermediate subdirectory (`subdir`, a case found in production on the user's "Tekken 3" disc).
 */
function serialToBootLine(serial, { ps2 = false, subdir = null } = {}) {
    const [prefix, digits] = serial.split('-');
    const exe = `${prefix}_${digits.slice(0, 3)}.${digits.slice(3)}`;
    if (ps2) return `BOOT2 = cdrom0:\\${exe};1\r\nVER = 1.00\r\nVMODE = NTSC\r\n`;
    const target = subdir ? `${subdir}\\${exe}` : exe;
    return `BOOT = cdrom:\\${target};1\r\nTCB = 4\r\nEVENT = 16\r\nSTACK = 801FFFF0\r\n`;
}

/**
 * PS3/PSP/Vita PARAM.SFO binary: "\0PSF" magic + 20-byte header + 16-byte index entries +
 * key table + data table. Numeric values are int32 (`0x0404`), the rest null-terminated UTF-8 (`0x0204`).
 */
function buildFakeParamSfo(fields) {
    const keys = Object.keys(fields);
    const keyBufs = keys.map((k) => Buffer.concat([Buffer.from(k, 'ascii'), Buffer.from([0])]));
    const indexTable = Buffer.alloc(keys.length * 16);
    const dataBufs = [];
    let keyOffset = 0;
    let dataOffset = 0;
    keys.forEach((k, i) => {
        const val = fields[k];
        const isInt = typeof val === 'number';
        let dataBuf;
        if (isInt) {
            dataBuf = Buffer.alloc(4);
            dataBuf.writeInt32LE(val, 0);
        } else {
            dataBuf = Buffer.from(`${val}\0`, 'utf8');
        }
        const off = i * 16;
        indexTable.writeUInt16LE(keyOffset, off);
        indexTable.writeUInt16LE(isInt ? 0x0404 : 0x0204, off + 2);
        indexTable.writeUInt32LE(dataBuf.length, off + 4);
        indexTable.writeUInt32LE(dataBuf.length, off + 8);
        indexTable.writeUInt32LE(dataOffset, off + 12);
        dataBufs.push(dataBuf);
        keyOffset += keyBufs[i].length;
        dataOffset += dataBuf.length;
    });
    const keyTable = Buffer.concat(keyBufs);
    const header = Buffer.alloc(20);
    Buffer.from([0x00, 0x50, 0x53, 0x46]).copy(header, 0); // "\0PSF" magic
    header.writeUInt32LE(0x00000101, 4);
    const keyTableStart = 20 + indexTable.length;
    header.writeUInt32LE(keyTableStart, 8);
    header.writeUInt32LE(keyTableStart + keyTable.length, 12);
    header.writeUInt32LE(keys.length, 16);
    return Buffer.concat([header, indexTable, keyTable, Buffer.concat(dataBufs)]);
}

/**
 * The pixel data of an 8-bit RGBA PNG (mirroring the `encodePng` contract of
 * `lib/launchers/shared/png-encode.js`): the IDAT chunks via `zlib.inflateSync`, with 1 filter
 * byte (0 = none) per row. Bad signature / non-0 filter -> throws.
 */
function inflatePngPixels(png, width, height) {
    const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    if (!png.subarray(0, 8).equals(sig)) throw new Error('not a PNG signature');
    let offset = 8;
    const idat = [];
    while (offset < png.length) {
        const len = png.readUInt32BE(offset);
        const type = png.toString('ascii', offset + 4, offset + 8);
        if (type === 'IDAT') idat.push(png.subarray(offset + 8, offset + 8 + len));
        offset += 12 + len;
    }
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const rowBytes = width * 4;
    const pixels = Buffer.alloc(rowBytes * height);
    for (let y = 0; y < height; y++) {
        if (raw[y * (rowBytes + 1)] !== 0) throw new Error(`unexpected PNG filter in row ${y}`);
        raw.copy(pixels, y * rowBytes, y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1));
    }
    return pixels;
}

// --- Zip (lib/launchers/shared/zip-reader.js) ---

function crc32(buf) {
    let crc = ~0;
    for (let i = 0; i < buf.length; i++) {
        crc ^= buf[i];
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
    }
    return (~crc) >>> 0;
}

// A hand-built, minimal zip file (local header + data, THEN central directory + EOCD)
// with one or more entries — `method`: 0 = stored, 8 = deflate (`zlib.deflateRawSync`).
function buildFakeZip(fileEntries) {
    const localParts = [];
    const cdParts = [];
    let offset = 0;
    for (const { name, data, method = 0 } of fileEntries) {
        const nameBuf = Buffer.from(name, 'utf8');
        const compData = method === 8 ? zlib.deflateRawSync(data) : data;
        const crc = crc32(data);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(method, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(0, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(compData.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        localParts.push(local, nameBuf, compData);

        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(0, 8);
        cd.writeUInt16LE(method, 10);
        cd.writeUInt16LE(0, 12);
        cd.writeUInt16LE(0, 14);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(compData.length, 20);
        cd.writeUInt32LE(data.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt16LE(0, 30);
        cd.writeUInt16LE(0, 32);
        cd.writeUInt16LE(0, 34);
        cd.writeUInt16LE(0, 36);
        cd.writeUInt32LE(0, 38);
        cd.writeUInt32LE(offset, 42);
        cdParts.push(cd, nameBuf);

        offset += local.length + nameBuf.length + compData.length;
    }
    const localBuf = Buffer.concat(localParts);
    const cdBuf = Buffer.concat(cdParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(fileEntries.length, 8);
    eocd.writeUInt16LE(fileEntries.length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(localBuf.length, 16);
    eocd.writeUInt16LE(0, 20);
    return Buffer.concat([localBuf, cdBuf, eocd]);
}

// One MessagePack value of the subset libretro-db writes (lib/launchers/shared/libretro-rdb.js): nil, bool, ints, str, bin (a Buffer),
// map (a plain object), array.
function msgpackValue(v) {
    if (v === null || v === undefined) return Buffer.from([0xc0]);
    if (v === true || v === false) return Buffer.from([v ? 0xc3 : 0xc2]);
    if (Buffer.isBuffer(v)) {
        const head = v.length < 0x100 ? Buffer.from([0xc4, v.length]) : Buffer.from([0xc5, v.length >> 8, v.length & 0xff]);
        return Buffer.concat([head, v]);
    }
    if (typeof v === 'number') {
        if (Number.isInteger(v) && v >= 0 && v <= 0x7f) return Buffer.from([v]);
        if (Number.isInteger(v) && v < 0 && v >= -32) return Buffer.from([v + 0x100]);
        const b = Buffer.alloc(5);
        if (v >= 0) { b[0] = 0xce; b.writeUInt32BE(v, 1); } else { b[0] = 0xd2; b.writeInt32BE(v, 1); }
        return b;
    }
    if (typeof v === 'string') {
        const s = Buffer.from(v, 'utf8');
        const head = s.length < 32 ? Buffer.from([0xa0 | s.length])
            : s.length < 0x100 ? Buffer.from([0xd9, s.length]) : Buffer.from([0xda, s.length >> 8, s.length & 0xff]);
        return Buffer.concat([head, s]);
    }
    if (Array.isArray(v)) {
        return Buffer.concat([v.length < 16 ? Buffer.from([0x90 | v.length]) : Buffer.from([0xdc, v.length >> 8, v.length & 0xff]),
            ...v.map(msgpackValue)]);
    }
    const entries = Object.entries(v);
    const head = entries.length < 16 ? Buffer.from([0x80 | entries.length]) : Buffer.from([0xde, entries.length >> 8, entries.length & 0xff]);
    return Buffer.concat([head, ...entries.flatMap(([k, x]) => [msgpackValue(k), msgpackValue(x)])]);
}

// A RetroArch content database file (`<System>.rdb`, "RARCHDB"): the header, the records, a nil, the `{ count }` metadata map.
// `crc` given as a hex string becomes the 4-byte binary field the real files carry.
function buildFakeRdb(records, { badMagic = false } = {}) {
    const body = Buffer.concat(records.map((r) => msgpackValue(Object.fromEntries(Object.entries(r).map(([k, v]) => [
        k, k === 'crc' && typeof v === 'string' ? Buffer.from(v.padStart(8, '0'), 'hex') : v,
    ])))));
    const header = Buffer.alloc(16);
    header.write(badMagic ? 'NOTADB!' : 'RARCHDB', 0, 'latin1');
    header.writeBigUInt64BE(BigInt(16 + body.length + 1), 8);
    return Buffer.concat([header, body, Buffer.from([0xc0]), msgpackValue({ count: records.length })]);
}

// A `.pbp` package (PSP EBOOT / PS1 eboot): the 40-byte header (`\0PBP`, version, 8 section offsets) + PARAM.SFO + ICON0.PNG.
function buildFakePbp({ paramSfo, icon0 }) {
    const header = Buffer.alloc(40);
    Buffer.from([0x00, 0x50, 0x42, 0x50]).copy(header, 0); // "\0PBP"
    header.writeUInt32LE(0x00010001, 4);
    const iconBuf = icon0 || Buffer.alloc(0);
    const sfoStart = 40;
    const iconStart = sfoStart + paramSfo.length;
    const end = iconStart + iconBuf.length;
    const offsets = [sfoStart, iconStart, end, end, end, end, end, end];
    offsets.forEach((o, i) => header.writeUInt32LE(o, 8 + i * 4));
    return Buffer.concat([header, paramSfo, iconBuf]);
}

// The native GC/Wii disc header (Dolphin): Game ID 6 bytes @0, Wii magic @0x18 / GC magic @0x1c, title (null-terminated
// ASCII) @0x20 — layout verified with hexdump on the machine.
function buildDiscHeader({ gameId = 'SMNP77', title = 'New Super Mario Bros: Arcadia', wii = true } = {}) {
    const buf = Buffer.alloc(0x60);
    Buffer.from(gameId, 'ascii').copy(buf, 0);
    if (wii) buf.writeUInt32BE(0x5d1c9ea3, 0x18);
    else buf.writeUInt32BE(0xc2339f3d, 0x1c);
    Buffer.from(title, 'ascii').copy(buf, 0x20);
    return buf;
}

// A `.wbfs`: the WBFS header, then the first disc's header at exactly `2^hdSecShift` bytes.
function buildFakeWbfs(discHeader, hdSecShift = 9) {
    const hdSectorSize = 1 << hdSecShift;
    const buf = Buffer.alloc(hdSectorSize + 0x60);
    Buffer.from('WBFS', 'ascii').copy(buf, 0);
    buf.writeUInt32BE(0x000c2000, 4); // n_hd_sec — the value seen on the machine, not relevant here
    buf.writeUInt8(hdSecShift, 8);
    buf.writeUInt8(21, 9); // wbfs_sec_sz_s — the value seen on the machine (2^21), not relevant to the parser
    discHeader.copy(buf, hdSectorSize);
    return buf;
}

// A `.rvz`/`.wia` head as `dolphin-tool convert` writes it (checked on real output): header 1 (0x48 bytes, magic `RVZ\x01` /
// `WIA\x01` @0), header 2 (`disc_type` @0x48: 1 = GC, 2 = Wii; …) and its uncompressed `disc_header[0x80]` @0x58.
function buildFakeWia(discHeader, { magic = 'RVZ\x01', discType = 2 } = {}) {
    const buf = Buffer.alloc(0x58 + 0x80 + 0x40);
    Buffer.from(magic, 'latin1').copy(buf, 0);
    buf.writeUInt32BE(0x01000000, 4); // version
    buf.writeUInt32BE(discType, 0x48);
    discHeader.copy(buf, 0x58);
    return buf;
}

// A minimal LZ4 *block* compressor (greedy, offsets up to 256 back — enough for the fixtures) that keeps the format's
// end-of-block rules (no match in the last 12 bytes, the last 5 are literals) — the codec of a ZSO / CSO v2 block.
function lz4CompressBlock(src) {
    const out = [];
    const n = src.length;
    const pushLength = (rest) => { for (; rest >= 255; rest -= 255) out.push(255); out.push(rest); };
    let anchor = 0;
    const emit = (litEnd, matchLen, offset) => {
        const litLen = litEnd - anchor;
        out.push((Math.min(litLen, 15) << 4) | (matchLen ? Math.min(matchLen - 4, 15) : 0));
        if (litLen >= 15) pushLength(litLen - 15);
        for (let k = anchor; k < litEnd; k++) out.push(src[k]);
        if (!matchLen) return;
        out.push(offset & 255, offset >> 8);
        if (matchLen - 4 >= 15) pushLength(matchLen - 4 - 15);
    };
    let i = 0;
    while (i < n - 12) {
        let best = 0;
        let bestOff = 0;
        for (let off = 1; off <= Math.min(i, 256); off++) {
            let len = 0;
            while (i + len < n - 5 && src[i + len] === src[i + len - off]) len++;
            if (len > best) { best = len; bestOff = off; }
        }
        if (best >= 4) {
            emit(i, best, bestOff);
            i += best;
            anchor = i;
        } else {
            i += 1;
        }
    }
    emit(n, 0, 0);
    return Buffer.from(out);
}

/**
 * A compressed ISO from an ISO buffer — the same content block by block, so a decode can be compared byte for byte
 * (lib/launchers/shared/cso-reader.js). `magic` 'CISO' (v0/v1 raw deflate, v2 deflate + LZ4 for the blocks in `lz4Blocks`) or
 * 'ZISO' (LZ4); `plainBlocks` (and in v2 any block that does not shrink) are stored uncompressed (v0/v1/ZISO: index bit 31; v2: at
 * the full block size); `shift` aligns every
 * block to 2^shift bytes (zero padding after it).
 */
function buildFakeCso(isoBuf, {
    blockSize = ISO_SECTOR, magic = 'CISO', version = 1, shift = 0, plainBlocks = [], lz4Blocks = [],
} = {}) {
    const numBlocks = Math.ceil(isoBuf.length / blockSize);
    const headerSize = 24;
    const align = 2 ** shift;
    const alignUp = (n) => Math.ceil(n / align) * align;
    const v2 = magic === 'CISO' && version >= 2;
    const stored = [];
    const index = [];
    let offset = alignUp(headerSize + (numBlocks + 1) * 4);
    const lead = Buffer.alloc(offset - headerSize - (numBlocks + 1) * 4);
    for (let i = 0; i < numBlocks; i++) {
        const block = Buffer.alloc(blockSize);
        isoBuf.copy(block, 0, i * blockSize, Math.min((i + 1) * blockSize, isoBuf.length));
        let data;
        let flag = false;
        if (plainBlocks.includes(i)) {
            data = block;
            flag = !v2;
        } else if (magic === 'ZISO' || (v2 && lz4Blocks.includes(i))) {
            data = lz4CompressBlock(block);
            flag = v2;
        } else {
            data = zlib.deflateRawSync(block);
        }
        if (v2 && data.length >= blockSize) { // as maxcso writes it: an incompressible block is stored (v2: by its size)
            data = block;
            flag = false;
        }
        const padded = Buffer.alloc(alignUp(data.length));
        data.copy(padded);
        index.push(((offset / align) | (flag ? 0x80000000 : 0)) >>> 0);
        stored.push(padded);
        offset += padded.length;
    }
    index.push(offset / align);
    const header = Buffer.alloc(headerSize);
    Buffer.from(magic, 'latin1').copy(header, 0);
    header.writeUInt32LE(headerSize, 4);
    header.writeBigUInt64LE(BigInt(isoBuf.length), 8);
    header.writeUInt32LE(blockSize, 16);
    header[20] = version;
    header[21] = shift;
    const indexBuf = Buffer.alloc(index.length * 4);
    index.forEach((v, i) => indexBuf.writeUInt32LE(v, i * 4));
    return Buffer.concat([header, indexBuf, lead, ...stored]);
}

// A `.gcz` (Dolphin's CompressedBlob, the layout of a real `dolphin-tool convert -f gcz` output): the 32-byte LE header, the u64 block
// pointers (top bit = stored), the u32 hashes (not checked — zero here), then zlib blocks (with their header). `storeFirst` stores
// block 0 uncompressed.
function buildFakeGcz(disc, { blockSize = 0x4000, storeFirst = false } = {}) {
    const numBlocks = Math.max(1, Math.ceil(disc.length / blockSize));
    const blocks = [];
    const pointers = Buffer.alloc(numBlocks * 8);
    let pos = 0n;
    for (let i = 0; i < numBlocks; i++) {
        const block = Buffer.alloc(blockSize);
        disc.copy(block, 0, i * blockSize, Math.min((i + 1) * blockSize, disc.length));
        const store = storeFirst && i === 0;
        const data = store ? block : zlib.deflateSync(block);
        pointers.writeBigUInt64LE(store ? pos | (1n << 63n) : pos, i * 8);
        pos += BigInt(data.length);
        blocks.push(data);
    }
    const header = Buffer.alloc(32);
    header.writeUInt32LE(0xb10bc001, 0);
    header.writeBigUInt64LE(pos, 8);
    header.writeBigUInt64LE(BigInt(numBlocks * blockSize), 16);
    header.writeUInt32LE(blockSize, 24);
    header.writeUInt32LE(numBlocks, 28);
    return Buffer.concat([header, pointers, Buffer.alloc(numBlocks * 4), ...blocks]);
}

// A GC/Wii `.ciso` (Dolphin's CISOBlob): a 0x8000-byte header (`CISO`, block_size u32 LE, a 1-byte-per-block presence map), then the
// present blocks in order — here every block is present.
function buildFakeDolphinCiso(disc, blockSize = 0x8000) {
    const numBlocks = Math.max(1, Math.ceil(disc.length / blockSize));
    const header = Buffer.alloc(0x8000);
    Buffer.from('CISO', 'latin1').copy(header, 0);
    header.writeUInt32LE(blockSize, 4);
    header.fill(1, 8, 8 + numBlocks);
    const data = Buffer.alloc(numBlocks * blockSize);
    disc.copy(data);
    return Buffer.concat([header, data]);
}

/**
 * A Switch NSP / NSZ container (PFS0): `PFS0`, u32 file count, u32 name-table size, u32 reserved; 24 bytes per file (u64 data offset,
 * u64 size, u32 name offset, u32 reserved); the NUL-terminated names; the file data. `files`: `[{ name, data: Buffer|string }]`.
 */
function buildFakePfs0(files) {
    const names = Buffer.concat(files.map((f) => Buffer.from(`${f.name}\0`, 'utf8')));
    const datas = files.map((f) => (Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data || ''), 'utf8')));
    const head = Buffer.alloc(16 + 24 * files.length);
    head.write('PFS0', 0, 'latin1');
    head.writeUInt32LE(files.length, 4);
    head.writeUInt32LE(names.length, 8);
    let dataOffset = 0;
    let nameOffset = 0;
    files.forEach((f, i) => {
        const at = 16 + 24 * i;
        head.writeBigUInt64LE(BigInt(dataOffset), at);
        head.writeBigUInt64LE(BigInt(datas[i].length), at + 8);
        head.writeUInt32LE(nameOffset, at + 16);
        dataOffset += datas[i].length;
        nameOffset += Buffer.byteLength(f.name, 'utf8') + 1;
    });
    return Buffer.concat([head, names, ...datas]);
}

/**
 * A PS2 BIOS image (4 MiB) with only what `ps2RomVer` reads (lib/emu-setup/bios-catalog.js): the ROMDIR at 0x2700 — `RESET` (its file
 * fills 0..0x2700), `ROMDIR`, `ROMVER` records (name[10] + u16 + u32 size) — and the ROMVER text right after the ROMDIR file.
 * `romver`: e.g. '0200EC20040614'; `size`: another image size (a dump that is not a PS2 BIOS).
 */
function buildFakePs2Bios(romver = '0200EC20040614', size = 4 * 1024 * 1024) {
    const buf = Buffer.alloc(size);
    const record = (at, name, fileSize) => {
        buf.write(name, at, 'latin1');
        buf.writeUInt32LE(fileSize, at + 12);
    };
    record(0x2700, 'RESET', 0x2700);
    record(0x2710, 'ROMDIR', 0x40);
    record(0x2720, 'ROMVER', 0x10);
    buf.write(`${romver}\n`, 0x2740, 'latin1');
    return buf;
}

// --- melonDS: an NDS header + icon/title block (GBATEK layout, lib/launchers/melonds-rom-header.js) ---

function packBgr555(r, g, b) {
    return (r & 0x1f) | ((g & 0x1f) << 5) | ((b & 0x1f) << 10);
}

function buildFakeNds({
    title = 'GAME TITLE', gamecode = 'ABCD', iconOffset = 0x200,
    bitmap = Buffer.alloc(0x200), palette = Buffer.alloc(0x20), englishTitle = 'Fake Game',
} = {}) {
    const size = iconOffset + 0x340 + 0x100;
    const buf = Buffer.alloc(size);
    Buffer.from(title, 'ascii').copy(buf, 0, 0, 12);
    Buffer.from(gamecode, 'ascii').copy(buf, 0x0c, 0, 4);
    buf.writeUInt32LE(iconOffset, 0x68);
    bitmap.copy(buf, iconOffset + 0x20);
    palette.copy(buf, iconOffset + 0x220);
    const titleBuf = Buffer.from(englishTitle, 'utf16le');
    titleBuf.copy(buf, iconOffset + 0x340, 0, Math.min(titleBuf.length, 0x100 - 2));
    return buf;
}

// Minimal, uncompressed 32-bit TGA (the fixed shape of the Wii U iconTex.tga): 18-byte header +
// raw BGRA pixel data. With `bottomUp: true` (the actual storage direction of Wii U icons)
// the rows are written to the buffer in reverse order (the decoder flips them back).
function buildFakeTga(width, height, pixelsRgba, { bottomUp = true } = {}) {
    const header = Buffer.alloc(18);
    header[2] = 2; // image type: uncompressed truecolor
    header.writeUInt16LE(width, 12);
    header.writeUInt16LE(height, 14);
    header[16] = 32; // bpp
    header[17] = bottomUp ? 0x08 : 0x28; // alpha bits=8, bit5 (0x20) = origin top/bottom

    const body = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
        const srcRow = bottomUp ? (height - 1 - y) : y;
        for (let x = 0; x < width; x++) {
            const s = (srcRow * width + x) * 4;
            const d = (y * width + x) * 4;
            // TGA truecolor: B, G, R, A storage order.
            body[d] = pixelsRgba[s + 2];
            body[d + 1] = pixelsRgba[s + 1];
            body[d + 2] = pixelsRgba[s];
            body[d + 3] = pixelsRgba[s + 3];
        }
    }
    return Buffer.concat([header, body]);
}

// A PSP UMD image: `PSP_GAME/PARAM.SFO` + optional `PSP_GAME/ICON0.PNG` (the PSP counterpart of the PS3 `PS3_GAME/` pattern);
// `noPspGame` -> an empty `PSP_GAME` folder.
function buildPspIso({ paramSfo, icon0, noMagic = false, noPspGame = false } = {}) {
    const game = {};
    if (!noPspGame) {
        game['PARAM.SFO'] = paramSfo;
        if (icon0) game['ICON0.PNG'] = icon0;
    }
    return buildFakeIso({ PSP_GAME: game }, { noMagic });
}

module.exports = {
    ISO_SECTOR, RAW_SECTOR, RAW_DATA_OFFSET, buildPspIso,
    isoDirRecord, buildFakeIso, serialToBootLine, buildFakeParamSfo, buildFakePbp, inflatePngPixels, buildFakeZip, msgpackValue,
    buildFakeRdb, buildDiscHeader, buildFakeWbfs, buildFakeWia, lz4CompressBlock, buildFakeCso, buildFakeGcz, buildFakeDolphinCiso,
    buildFakePfs0, buildFakePs2Bios, packBgr555, buildFakeNds, buildFakeTga,
};
