'use strict';

// Records the offscreen page (user-guide-harness.js) into an animated WebP, with nothing but Electron: the window's `paint` frames —
// sent only when something changed — are sampled on a steady clock and scaled down; each sample keeps only the rectangle that changed
// (a still one just lengthens the last frame), and at the end Chromium's own canvas encoder makes each rectangle a lossy WebP, which
// user-guide-webp-mux.js joins into the clip. Real time is kept: a pause in the script is a pause in the clip.

const fs = require('node:fs');
const { WIDTH, HEIGHT } = require('./user-guide-harness.js');
const { framesDue, frameDurations, changedRect, cropRgba } = require('./user-guide-frame-diff.js');
const { muxAnimatedWebp } = require('./user-guide-webp-mux.js');

const FPS = 15;
const OUT_WIDTH = 960;
const QUALITY = 0.8; // the canvas WebP encoder's lossy quality, 0–1

const FULL_PAGE = { x: 0, y: 0, width: WIDTH, height: HEIGHT };

// The output size: the recorded region's aspect at `width`, both sides even.
function outSize(width, region) {
    const even = (n) => Math.round(n / 2) * 2;
    return { width: even(width), height: even((width * region.height) / region.width) };
}

// One rectangle → a still WebP, encoded in the page itself (an OffscreenCanvas: no resource load, the page's CSP does not apply).
async function encodeStill(wc, rgba, w, h, quality) {
    const b64 = await wc.executeJavaScript(`(async () => {
        const bin = atob(${JSON.stringify(rgba.toString('base64'))});
        const px = new Uint8ClampedArray(bin.length);
        for (let i = 0; i < bin.length; i++) px[i] = bin.charCodeAt(i);
        const canvas = new OffscreenCanvas(${w}, ${h});
        canvas.getContext('2d').putImageData(new ImageData(px, ${w}, ${h}), 0, 0);
        const blob = await canvas.convertToBlob({ type: 'image/webp', quality: ${quality} });
        if (blob.type !== 'image/webp') throw new Error('no WebP encoder in this Chromium: ' + blob.type);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(s);
    })()`);
    return Buffer.from(b64, 'base64');
}

// Starts recording `win` — the page, or its `crop` region ({ x, y, width, height } in page pixels) — at `width` pixels; `stop(out)`
// encodes and writes the clip and resolves with its length.
function startRecording(win, { fps = FPS, width = OUT_WIDTH, quality = QUALITY, crop = null } = {}) {
    const region = crop || FULL_PAGE;
    const size = outSize(width, region);
    const wc = win.webContents;
    let latest = null; // the last painted NativeImage, not sampled yet
    const onPaint = (_event, _dirty, image) => { latest = image; };
    wc.on('paint', onPaint);
    wc.invalidate();

    const frames = []; // { rect, rgba, count }: a changed rectangle and how many clock frames it stays
    let prev = null; // the last sampled bitmap
    const startedAt = performance.now();
    let written = 0;
    const tick = () => {
        if (!prev && !latest) return; // nothing painted yet: the first frame then stands for the time before it too
        const due = framesDue(performance.now() - startedAt, fps, written);
        if (!due) return;
        written += due;
        if (latest) {
            const bitmap = (crop ? latest.crop(crop) : latest).resize({ ...size, quality: 'best' }).toBitmap();
            latest = null;
            const rect = changedRect(prev, bitmap, size.width, size.height);
            prev = bitmap;
            if (rect) {
                frames.push({ rect, rgba: cropRgba(bitmap, size.width, rect), count: due });
                return;
            }
        }
        frames[frames.length - 1].count += due;
    };
    const timer = setInterval(tick, Math.floor(1000 / fps / 2));

    return {
        async stop(out) {
            tick();
            clearInterval(timer);
            wc.off('paint', onPaint);
            const durations = frameDurations(frames.map((f) => f.count), fps);
            const encoded = [];
            for (const [i, f] of frames.entries()) {
                const webp = await encodeStill(wc, f.rgba, f.rect.w, f.rect.h, quality);
                encoded.push({ ...f.rect, ms: durations[i], webp });
            }
            fs.writeFileSync(out, muxAnimatedWebp({ ...size, frames: encoded }));
            return { frames: frames.length, seconds: written / fps };
        },
    };
}

module.exports = { startRecording };
