'use strict';

// lib/launchers/shared/libretro-thumbs.js — one libretro thumbnail: the libretro server, then its GitHub mirror (+ one symlink hop).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../../helpers/fs.js');
const {
    libretroThumbLabel, libretroThumbnailUrl, libretroMirrorUrl, inspectThumbnailFile, fetchLibretroThumbnail,
} = require('../../../lib/launchers/shared/libretro-thumbs.js');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const MIRROR = 'https://raw.githubusercontent.com/libretro-thumbnails';

// A fake network: url → body (Buffer / string) or a status number; records the asked URLs.
function fakeNet(routes) {
    const asked = [];
    const download = async (url, dest) => {
        asked.push(url);
        const body = routes[url];
        if (body === undefined || typeof body === 'number') return { ok: false, status: body || 404 };
        fs.writeFileSync(dest, body);
        return { ok: true, status: 200 };
    };
    return { asked, download };
}

test('libretroThumbLabel / the URLs — RetroArch\'s file-name rule, the server and the mirror layout', () => {
    assert.equal(libretroThumbLabel('Ratchet & Clank: Going?'), 'Ratchet _ Clank_ Going_');
    assert.equal(libretroThumbnailUrl('Sony - PlayStation', 'Tekken 3 (USA)'),
        'https://thumbnails.libretro.com/Sony%20-%20PlayStation/Named_Boxarts/Tekken%203%20(USA).png');
    assert.equal(libretroMirrorUrl('Sega - Master System - Mark III', 'Named_Snaps/Alex Kidd (USA, Europe).png'),
        `${MIRROR}/Sega_-_Master_System_-_Mark_III/master/Named_Snaps/Alex%20Kidd%20(USA%2C%20Europe).png`);
});

test('libretroThumbnailUrl — <base>/<System>/Named_Boxarts/<cleaned label>.png, URL-encoded', () => {
    assert.equal(
        libretroThumbnailUrl('Sony - PlayStation', 'CTR - Crash Team Racing (USA)'),
        'https://thumbnails.libretro.com/Sony%20-%20PlayStation/Named_Boxarts/CTR%20-%20Crash%20Team%20Racing%20(USA).png',
    );
    // a comma is URL-encoded too
    assert.equal(
        libretroThumbnailUrl('Sega - Mega Drive - Genesis', 'Addams Family, The'),
        'https://thumbnails.libretro.com/Sega%20-%20Mega%20Drive%20-%20Genesis/Named_Boxarts/Addams%20Family%2C%20The.png',
    );
});

test('fetchLibretroThumbnail — the server first; its picture → no mirror request', async () => {
    const dest = path.join(tmpDir('gl-lt-'), 'sub', 'Tekken 3 (USA).png');
    const server = libretroThumbnailUrl('Sony - PlayStation', 'Tekken 3 (USA)');
    const net = fakeNet({ [server]: PNG });
    assert.equal(await fetchLibretroThumbnail({ download: net.download, system: 'Sony - PlayStation', label: 'Tekken 3 (USA)', dest }),
        true);
    assert.deepEqual(net.asked, [server]);
    assert.ok(fs.readFileSync(dest).equals(PNG));
});

test('fetchLibretroThumbnail — the server misses → the mirror (snap kind too); a boolean `download` works the same', async () => {
    const dest = path.join(tmpDir('gl-lt-'), 'x.png');
    const mirror = `${MIRROR}/Sony_-_PlayStation/master/Named_Snaps/Tekken%203%20(USA).png`;
    const net = fakeNet({ [mirror]: PNG });
    const download = async (url, d) => (await net.download(url, d)).ok;
    const ok = await fetchLibretroThumbnail({ download, system: 'Sony - PlayStation', label: 'Tekken 3 (USA)', kind: 'Named_Snaps', dest });
    assert.equal(ok, true);
    assert.equal(net.asked.length, 2);
    assert.equal(net.asked[1], mirror);
});

test('fetchLibretroThumbnail — a mirror symlink (its target path as text) is followed once, inside the repo', async () => {
    const dest = path.join(tmpDir('gl-lt-'), 'x.png');
    const link = `${MIRROR}/Sony_-_PlayStation/master/Named_Boxarts/Aconcagua%20(Japan)%20(Disc%202).png`;
    const target = `${MIRROR}/Sony_-_PlayStation/master/Named_Boxarts/Aconcagua%20(Japan).png`;
    const net = fakeNet({ [link]: 'Aconcagua (Japan).png', [target]: PNG });
    assert.equal(await fetchLibretroThumbnail({
        download: net.download, system: 'Sony - PlayStation', label: 'Aconcagua (Japan) (Disc 2)', dest,
    }), true);
    assert.equal(net.asked[2], target);
    assert.ok(fs.readFileSync(dest).equals(PNG));
});

test('fetchLibretroThumbnail — nothing anywhere / a non-picture / a link out of the repo → false, no file left behind', async () => {
    const dir = tmpDir('gl-lt-');
    const dest = path.join(dir, 'x.png');
    const sys = 'Sony - PlayStation';
    assert.equal(await fetchLibretroThumbnail({ download: fakeNet({}).download, system: sys, label: 'Nope', dest }), false);
    const html = fakeNet({ [libretroThumbnailUrl(sys, 'Nope')]: '<html>parked domain</html>' });
    assert.equal(await fetchLibretroThumbnail({ download: html.download, system: sys, label: 'Nope', dest }), false);
    const escape = fakeNet({ [`${MIRROR}/Sony_-_PlayStation/master/Named_Boxarts/Nope.png`]: '../../../etc/x.png' });
    assert.equal(await fetchLibretroThumbnail({ download: escape.download, system: sys, label: 'Nope', dest }), false);
    assert.equal(escape.asked.length, 2); // the escaping link was not followed
    const throws = async () => { throw new Error('boom'); };
    assert.equal(await fetchLibretroThumbnail({ download: throws, system: sys, label: 'Nope', dest }), false);
    assert.equal(await fetchLibretroThumbnail({ download: undefined, system: sys, label: 'Nope', dest }), false);
    assert.equal(fs.existsSync(dest), false);
});

test('inspectThumbnailFile — picture / link / other', () => {
    const dir = tmpDir('gl-lt-');
    const write = (name, body) => { const p = path.join(dir, name); fs.writeFileSync(p, body); return p; };
    assert.equal(inspectThumbnailFile(write('a.png', PNG), 'Named_Boxarts'), 'image');
    assert.equal(inspectThumbnailFile(write('b.png', Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'Named_Boxarts'), 'image');
    assert.deepEqual(inspectThumbnailFile(write('c.png', '../Named_Boxarts/Other (USA).png\n'), 'Named_Snaps'),
        { link: 'Named_Boxarts/Other (USA).png' });
    assert.equal(inspectThumbnailFile(write('d.png', 'just text'), 'Named_Boxarts'), null);
    assert.equal(inspectThumbnailFile(write('e.png', `${'x'.repeat(600)}.png`), 'Named_Boxarts'), null);
    assert.equal(inspectThumbnailFile(path.join(dir, 'missing.png'), 'Named_Boxarts'), null);
});

test('libretroRepoName / the mirror — MAME 2003-Plus is served from the MAME repo', () => {
    const { libretroRepoName } = require('../../../lib/launchers/shared/libretro-thumbs.js');
    assert.equal(libretroRepoName('MAME 2003-Plus'), 'MAME');
    assert.equal(libretroRepoName('Sony - PlayStation'), 'Sony_-_PlayStation');
    assert.equal(libretroMirrorUrl('MAME 2003-Plus', 'Named_Boxarts/Galaga.png'), `${MIRROR}/MAME/master/Named_Boxarts/Galaga.png`);
});

test('fetchLibretroThumbnail — listed names: mirror only, each as listed (a raw `&` stays), saved under the label', async () => {
    const dest = path.join(tmpDir('gl-lt-'), 'Metal Mech - Man _ Machine (Jaleco) (USA).png');
    const sys = 'Nintendo - Nintendo Entertainment System';
    const want = `${MIRROR}/Nintendo_-_Nintendo_Entertainment_System/master/Named_Boxarts/Metal%20Mech%20-%20Man%20%26%20Machine%20(US).png`;
    const net = fakeNet({ [want]: PNG });
    assert.equal(await fetchLibretroThumbnail({
        download: net.download, system: sys, label: 'Metal Mech - Man & Machine (Jaleco) (USA)',
        names: ['Metal Mech - Man & Machine (US)'], mirrorOnly: true, dest,
    }), true);
    assert.deepEqual(net.asked, [want]);
    // blind names (no listing): the server and the mirror for each, in order
    const blind = fakeNet({});
    await fetchLibretroThumbnail({ download: blind.download, system: sys, label: 'A (Pub) (USA)', names: ['A (Pub) (USA)', 'A (USA)'], dest });
    assert.equal(blind.asked.length, 4);
    assert.match(blind.asked[3], /Named_Boxarts\/A%20\(USA\)\.png$/);
});
