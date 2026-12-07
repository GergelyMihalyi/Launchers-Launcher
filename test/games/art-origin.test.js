'use strict';

// lib/games/art-origin.js — where a game's cover / background comes from, and why a cover is missing.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CACHE_ORIGINS, pictureOrigin, missingCoverReason, describeArt } = require('../../lib/games/art-origin.js');

const root = path.join(__dirname, '..', '..');
const where = (kind) => ({
    kind, coversRoot: '/h/.local/share/launchers-launcher/covers',
    manualRoots: ['/h/Pictures/launchers-launcher/covers', '/h/Pictures/launchers-launcher/heroes'],
});

test('pictureOrigin — manual folders, the cache by subfolder (downloaded / extracted), else the source\'s own files', () => {
    assert.deepEqual(pictureOrigin('/h/Pictures/launchers-launcher/covers/steam/1.png', where('steam')),
        { origin: 'manual', path: '/h/Pictures/launchers-launcher/covers/steam/1.png' });
    assert.deepEqual(pictureOrigin('/h/Pictures/launchers-launcher/heroes/ryujinx/0100.jpg', where('ryujinx')).origin, 'manual');
    assert.deepEqual(pictureOrigin('/h/.local/share/launchers-launcher/covers/ryujinx/0100F2C0115B6000.jpg', where('ryujinx')),
        { origin: 'downloaded', service: 'api.nlib.cc', path: '/h/.local/share/launchers-launcher/covers/ryujinx/0100F2C0115B6000.jpg' });
    assert.equal(pictureOrigin('/h/.local/share/launchers-launcher/covers/ryujinx-meta/0100/banner.jpg', where('ryujinx')).service,
        'api.nlib.cc');
    assert.equal(pictureOrigin('/h/.local/share/launchers-launcher/covers/cemu/0005.png', where('cemu')).origin, 'extracted');
    assert.equal(pictureOrigin('/h/.local/share/launchers-launcher/covers/unknown/x.png', where('x')).origin, 'cache');
    assert.deepEqual(pictureOrigin('/h/.steam/steam/appcache/librarycache/620/library_600x900.jpg', where('steam')),
        { origin: 'source', path: '/h/.steam/steam/appcache/librarycache/620/library_600x900.jpg' });
    assert.deepEqual(pictureOrigin('/h/.config/retroarch/thumbnails/Nintendo - SNES/Named_Boxarts/F-Zero.png', where('retroarch')).service,
        'libretro-thumbnails');
    // a look-alike folder name is not inside the root
    assert.equal(pictureOrigin('/h/Pictures/launchers-launcher/covers-old/x.png', where('steam')).origin, 'source');
    assert.equal(pictureOrigin(null, where('steam')), null);
    assert.equal(pictureOrigin('relative/x.png', where('steam')), null);
});

test('missingCoverReason — no lookup key, the switch off, nothing downloaded; a non-downloading source gives none', () => {
    assert.deepEqual(missingCoverReason({ kind: 'ryujinx', params: { titleId: null }, downloadOn: true }), { origin: 'none', reason: 'noKey' });
    assert.deepEqual(missingCoverReason({ kind: 'ryujinx', params: { titleId: '0100F2C0115B6000' }, downloadOn: false }),
        { origin: 'none', reason: 'downloadOff', service: 'api.nlib.cc' });
    assert.deepEqual(missingCoverReason({ kind: 'pcsx2', params: { serial: 'SCUS-97472' }, downloadOn: true }),
        { origin: 'none', reason: 'notDownloaded', service: 'xlenore/ps2-covers' });
    // RetroArch looks up by name — there is always a key
    assert.deepEqual(missingCoverReason({ kind: 'retroarch', params: {}, downloadOn: true }),
        { origin: 'none', reason: 'notDownloaded', service: 'libretro-thumbnails' });
    assert.deepEqual(missingCoverReason({ kind: 'steam', params: { appid: 620 }, downloadOn: true }), { origin: 'none', reason: 'none' });
    assert.deepEqual(missingCoverReason({ kind: 'custom', params: {}, downloadOn: true }), { origin: 'none', reason: 'none' });
});

test('describeArt — the source name, the cover (or why none), the background (or none)', () => {
    const art = describeArt({
        kind: 'ryujinx', params: { titleId: null }, cover: null,
        hero: '/h/.local/share/launchers-launcher/covers/ryujinx-meta/0100/banner.jpg', downloadOn: true, ...where('ryujinx'),
    });
    assert.equal(art.source, 'Ryujinx');
    assert.deepEqual(art.cover, { origin: 'none', reason: 'noKey' });
    assert.equal(art.hero.origin, 'downloaded');
    const steam = describeArt({ kind: 'steam', params: {}, cover: '/s/1.jpg', hero: null, downloadOn: true, ...where('steam') });
    assert.equal(steam.source, 'Steam');
    assert.deepEqual(steam.hero, { origin: 'none' });
    assert.equal(describeArt({ kind: 'custom', cover: null, hero: null, downloadOn: true, ...where('custom') }).source, null);
});

test('CACHE_ORIGINS — every cover cache folder of lib/launchers/ has a row (a new one would show as "the launcher\'s cache")', () => {
    const dir = path.join(root, 'lib', 'launchers');
    const files = fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.js'));
    const used = new Set();
    for (const f of files) {
        const src = fs.readFileSync(path.join(dir, String(f)), 'utf8');
        for (const m of src.matchAll(/\b(?:coverCacheDir|coverPath|resolveCachedCover|createCoverStore)\('([a-z0-9-]+)'/g)) used.add(m[1]);
    }
    assert.ok(used.size >= 8, `found only ${[...used]}`);
    for (const id of used) assert.ok(CACHE_ORIGINS[id], `covers/${id}/ has no CACHE_ORIGINS row`);
});
