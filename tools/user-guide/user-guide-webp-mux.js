'use strict';

// Animated WebP container writer, pure: still WebP images (each a changed rectangle of the clip, encoded by Chromium) → one looping
// animated WebP. Every frame replaces its rectangle (no blending, no disposal), so a frame never carries the lossy error of an earlier
// one. Format: https://developers.google.com/speed/webp/docs/riff_container

const u24 = (n) => Buffer.from([n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff]);

function chunk(fourcc, payload) {
    const head = Buffer.alloc(8);
    head.write(fourcc, 0, 'ascii');
    head.writeUInt32LE(payload.length, 4);
    return Buffer.concat([head, payload, payload.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

// The image chunks of a still WebP (`ALPH` + `VP8 `, or `VP8L`), as they go into an `ANMF`; `alpha` = it has an alpha channel.
function stillImageChunks(webp) {
    if (webp.toString('ascii', 0, 4) !== 'RIFF' || webp.toString('ascii', 8, 12) !== 'WEBP') throw new Error('not a WebP image');
    const parts = [];
    let alpha = false;
    for (let at = 12; at + 8 <= webp.length;) {
        const fourcc = webp.toString('ascii', at, at + 4);
        const size = webp.readUInt32LE(at + 4);
        const end = at + 8 + size + (size % 2);
        if (fourcc === 'ALPH' || fourcc === 'VP8 ' || fourcc === 'VP8L') parts.push(webp.subarray(at, end));
        if (fourcc === 'ALPH') alpha = true;
        at = end;
    }
    if (!parts.length) throw new Error('a WebP image without image data');
    return { data: Buffer.concat(parts), alpha };
}

// `frames`: [{ x, y, w, h, ms, webp }] — x / y even, the first frame the whole canvas. `loops` 0 = forever.
function muxAnimatedWebp({ width, height, frames, loops = 0 }) {
    let alpha = false;
    const anmf = frames.map((f) => {
        if (f.x % 2 || f.y % 2) throw new Error(`odd frame offset ${f.x},${f.y}`);
        const img = stillImageChunks(f.webp);
        alpha ||= img.alpha;
        const head = Buffer.concat([u24(f.x / 2), u24(f.y / 2), u24(f.w - 1), u24(f.h - 1), u24(f.ms), Buffer.from([0b10])]);
        return chunk('ANMF', Buffer.concat([head, img.data]));
    });
    const vp8x = Buffer.concat([Buffer.from([0b10 | (alpha ? 0b10000 : 0), 0, 0, 0]), u24(width - 1), u24(height - 1)]);
    const anim = Buffer.alloc(6);
    anim.writeUInt32LE(0xff000000, 0); // background: opaque black (BGRA), only a hint for the viewer
    anim.writeUInt16LE(loops, 4);
    const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), chunk('VP8X', vp8x), chunk('ANIM', anim), ...anmf]);
    const head = Buffer.alloc(8);
    head.write('RIFF', 0, 'ascii');
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body]);
}

module.exports = { stillImageChunks, muxAnimatedWebp };
