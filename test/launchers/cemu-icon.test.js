'use strict';

// lib/launchers/cemu-icon.js — a Cemu game's cover: `meta/iconTex.tga` → PNG in the launcher's cover cache. Covered on a synthetic,
// minimal TGA image (`buildFakeTga`), the PNG output decoded back pixel-exactly with `inflatePngPixels` (test/helpers/fixtures.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, withTempHome, mkdirp } = require('../helpers/fs.js');
const { inflatePngPixels, buildFakeTga } = require('../helpers/fixtures.js');
const { decodeTga, ensureCemuCover, MAX_ICON_TGA_BYTES } = require('../../lib/launchers/cemu-icon.js');
const { coverPath, resolveCachedCover } = require('../../lib/launchers/shared/cover-cache.js');
// the module's own cover store (createCoverStore('cemu', 'png'))
const cemuCoverPath = (id) => coverPath('cemu', id, 'png');
const resolveCemuCover = (id) => resolveCachedCover('cemu', id, 'png');

// 2x2 image, 4 clearly distinct colors (RGBA row-major, y=0 is the TOP of the image).
const SAMPLE_2X2 = Buffer.from([
    255, 0, 0, 255, 0, 255, 0, 255, // red, green
    0, 0, 255, 128, 255, 255, 0, 0, // half-transparent blue, fully transparent yellow
]);

test('decodeTga — decoding an uncompressed 32bpp TGA (bottom-to-top storage flipped)', () => {
    const tga = buildFakeTga(2, 2, SAMPLE_2X2, { bottomUp: true });
    const decoded = decodeTga(tga);
    assert.equal(decoded.width, 2);
    assert.equal(decoded.height, 2);
    assert.deepEqual(Uint8Array.from(decoded.pixels), Uint8Array.from(SAMPLE_2X2));
});

test('decodeTga — the top-to-bottom stored (origin bit=1) variant decodes correctly too', () => {
    const tga = buildFakeTga(2, 2, SAMPLE_2X2, { bottomUp: false });
    const decoded = decodeTga(tga);
    assert.deepEqual(Uint8Array.from(decoded.pixels), Uint8Array.from(SAMPLE_2X2));
});

test('decodeTga — null for an unsupported/corrupt TGA, never throws', () => {
    assert.equal(decodeTga(Buffer.alloc(4)), null); // header too short
    const rle = buildFakeTga(2, 2, SAMPLE_2X2);
    rle[2] = 10; // RLE-compressed image type — not supported
    assert.equal(decodeTga(rle), null);
    const huge = buildFakeTga(2, 2, SAMPLE_2X2);
    huge.writeUInt16LE(2000, 12); // width above the sanity limit
    assert.equal(decodeTga(huge), null);
});

test('ensureCemuCover / resolveCemuCover / cemuCoverPath — local TGA->PNG conversion, cached, self-healing', () => {
    const gameDir = tmpDir('gl-cemu-gamedir-');
    mkdirp(path.join(gameDir, 'meta'));
    fs.writeFileSync(path.join(gameDir, 'meta', 'iconTex.tga'), buildFakeTga(2, 2, SAMPLE_2X2));

    return withTempHome(() => {
        assert.equal(resolveCemuCover('0005000010143600'), null); // not cached yet

        const dest = ensureCemuCover(gameDir, '0005000010143600');
        assert.equal(dest, cemuCoverPath('0005000010143600'));
        assert.ok(fs.existsSync(dest));
        assert.deepEqual(inflatePngPixels(fs.readFileSync(dest), 2, 2), SAMPLE_2X2);

        assert.equal(resolveCemuCover('0005000010143600'), dest); // finds itself
        assert.equal(resolveCemuCover(null), null);
    }, 'gl-cemu-home-');
});

test('ensureCemuCover — null for a missing titleId / missing iconTex.tga, never throws', () => {
    return withTempHome(() => {
        assert.equal(ensureCemuCover('/does/not/exist', null), null);
        assert.equal(ensureCemuCover('/does/not/exist', 'deadbeefdeadbeef'), null);
    }, 'gl-cemu-home-');
});

test('ensureCemuCover — does NOT read a file above MAX_ICON_TGA_BYTES completely (freeze protection)', () => {
    const gameDir = tmpDir('gl-cemu-gamedir-');
    mkdirp(path.join(gameDir, 'meta'));
    const tgaPath = path.join(gameDir, 'meta', 'iconTex.tga');
    // Sparse file — the guard cares about its SIZE, not its content; it does not take that much disk.
    fs.writeFileSync(tgaPath, Buffer.alloc(0));
    fs.truncateSync(tgaPath, MAX_ICON_TGA_BYTES + 1);

    const origReadFileSync = fs.readFileSync;
    let readFileSyncCalled = false;
    fs.readFileSync = (...args) => {
        if (args[0] === tgaPath) readFileSyncCalled = true;
        return origReadFileSync(...args);
    };
    try {
        withTempHome(() => {
            assert.equal(ensureCemuCover(gameDir, '0005000010143600'), null);
        }, 'gl-cemu-home-');
        assert.equal(
            readFileSyncCalled, false,
            'the whole file was NOT read — the size check rejected it BEFORE readFileSync',
        );
    } finally {
        fs.readFileSync = origReadFileSync;
    }
});
