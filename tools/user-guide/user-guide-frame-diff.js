'use strict';

// The frame arithmetic of a recorded clip, pure: how many frames the steady clock owes (`framesDue`), each kept frame's duration in ms
// (`frameDurations`), the rectangle that changed between two frames (`changedRect`) and that rectangle cut out as RGBA (`cropRgba`).
// A frame is a raw BGRA bitmap (Electron's `NativeImage.toBitmap()` on Linux), `width` pixels wide.

// How many frames are owed at `elapsedMs` when `written` went out already: frame k shows the page during [k/fps, (k+1)/fps).
function framesDue(elapsedMs, fps, written) {
    return Math.max(0, Math.floor((elapsedMs * fps) / 1000) + 1 - written);
}

// Frame counts → ms per frame, rounded on the running total (so the clip's length does not drift by the rounding of each frame).
function frameDurations(counts, fps) {
    let total = 0;
    return counts.map((n) => {
        const start = Math.round((total * 1000) / fps);
        total += n;
        return Math.round((total * 1000) / fps) - start;
    });
}

// A frame's pixels as 32-bit words (copied when the buffer is not 4-byte aligned — a Uint32Array view needs that).
const pixels = (buf, n) => (buf.byteOffset % 4 ? new Uint32Array(Uint8Array.from(buf).buffer, 0, n) : new Uint32Array(buf.buffer, buf.byteOffset, n));

// The bounding box of the pixels that differ (null: identical), widened to even x / y — an animated WebP frame offset is stored halved.
// `prev` null = the whole frame.
function changedRect(prev, curr, width, height) {
    if (!prev) return { x: 0, y: 0, w: width, h: height };
    const a = pixels(prev, width * height);
    const b = pixels(curr, width * height);
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y++) {
        const row = y * width;
        let x = 0;
        while (x < width && a[row + x] === b[row + x]) x++;
        if (x === width) continue;
        let x2 = width - 1;
        while (a[row + x2] === b[row + x2]) x2--;
        if (x < minX) minX = x;
        if (x2 > maxX) maxX = x2;
        if (minY === height) minY = y;
        maxY = y;
    }
    if (maxX < 0) return null;
    const x = minX - (minX % 2);
    const y = minY - (minY % 2);
    return { x, y, w: maxX + 1 - x, h: maxY + 1 - y };
}

// The `rect` of a BGRA frame as an opaque RGBA buffer (the canvas ImageData order).
function cropRgba(bgra, width, rect) {
    const out = Buffer.alloc(rect.w * rect.h * 4);
    for (let row = 0; row < rect.h; row++) {
        let src = ((rect.y + row) * width + rect.x) * 4;
        let dst = row * rect.w * 4;
        for (let col = 0; col < rect.w; col++, src += 4, dst += 4) {
            out[dst] = bgra[src + 2];
            out[dst + 1] = bgra[src + 1];
            out[dst + 2] = bgra[src];
            out[dst + 3] = 255;
        }
    }
    return out;
}

module.exports = { framesDue, frameDurations, changedRect, cropRgba };
