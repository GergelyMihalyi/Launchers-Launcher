// @ts-check
'use strict';

// Decodes one LZ4 *block* (no frame, no checksum) — the compression of a ZSO block and of a CSO v2 LZ4 block (cso-reader.js). Pure,
// never throws: a malformed block → `null`.
//
// A block is a run of sequences: a token (high nibble = literal length, low nibble = match length − 4; 15 = more length bytes follow, each
// added, until one is < 255), the literals, then a 2-byte little-endian offset back into the output and the match copy (it may overlap
// what it copies — a run). The last sequence has literals only. Decoding stops once `maxOut` bytes are out (LZ4's "partial" decode, as
// PCSX2's ZSO reader does): an aligned container pads a block after its end.

/**
 * @param {Buffer} src the compressed block
 * @param {number} maxOut the decoded size limit (the container's block size)
 * @returns {Buffer|null}
 */
function decodeLz4Block(src, maxOut) {
    const out = Buffer.alloc(maxOut);
    let ip = 0;
    let op = 0;
    // a 15 nibble continues in extra bytes; `null` = the block ended inside the length
    const extendLength = (len) => {
        let b;
        do {
            if (ip >= src.length) return null;
            b = src[ip++];
            len += b;
        } while (b === 255);
        return len;
    };
    while (ip < src.length && op < maxOut) {
        const token = src[ip++];
        const litLen = (token >> 4) === 15 ? extendLength(15) : token >> 4;
        if (litLen == null || ip + litLen > src.length) return null;
        const litOut = Math.min(litLen, maxOut - op); // past maxOut: cut (the partial decode)
        src.copy(out, op, ip, ip + litOut);
        ip += litLen;
        op += litOut;
        if (ip === src.length || op === maxOut) break; // the last sequence (literals only), or the block is full
        if (ip + 2 > src.length) return null;
        const offset = src[ip] | (src[ip + 1] << 8);
        ip += 2;
        if (offset === 0 || offset > op) return null;
        const fullMatch = (token & 15) === 15 ? extendLength(15 + 4) : (token & 15) + 4;
        if (fullMatch == null) return null;
        const matchLen = Math.min(fullMatch, maxOut - op);
        if (offset >= matchLen) {
            out.copyWithin(op, op - offset, op - offset + matchLen);
            op += matchLen;
        } else {
            for (let i = 0; i < matchLen; i++, op++) out[op] = out[op - offset]; // overlapping: byte by byte
        }
    }
    return out.subarray(0, op);
}

module.exports = { decodeLz4Block };
