'use strict';

// lib/update/rpcs3-update.js — the RPCS3 AppImage updater: the pure parsers + a full run against a fake AppImage, a fake update API
// and a fake downloader (no network).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const {
    createRpcs3Updater, parseRpcs3LogVersion, updateApiUrl, parseUpdateResponse, isAppImageHeader, disableStartupCheck,
    BACKUP_SUFFIX,
} = require('../../lib/update/rpcs3-update.js');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
// A tiny "AppImage": ELF magic + `AI\x02` at offset 8 + a payload.
const fakeAppImage = (payload) => Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0x41, 0x49, 0x02, 0, 0, 0, 0, 0]), Buffer.from(payload)]);
const URL_NEW = 'https://github.com/RPCS3/rpcs3-binaries-linux/releases/download/build-x/rpcs3-v0.0.44-20683-26c0f450_linux64.AppImage';

function apiAnswer(latestBuf, currentBuf) {
    const node = (version, buf, url) => ({ version, linux: { download: url, size: buf.length, checksum: sha(buf).toUpperCase() } });
    return JSON.stringify({
        return_code: 1,
        latest_build: node('0.0.44-20683', latestBuf, URL_NEW),
        current_build: node('0.0.42-19990', currentBuf, URL_NEW.replace('20683', '19990')),
    });
}

test('parseRpcs3LogVersion — the first log line', () => {
    assert.deepEqual(parseRpcs3LogVersion('﻿RPCS3 v0.0.42-19990-41f0ecc1 Alpha | master\nArchitecture: x64'), { version: '0.0.42-19990', commit: '41f0ecc1' });
    assert.equal(parseRpcs3LogVersion('nothing'), null);
});

test('updateApiUrl — v3 linux x64 query, an empty commit still queries', () => {
    assert.equal(updateApiUrl('41f0ecc1'), 'https://update.rpcs3.net/?api=v3&c=41f0ecc1&os_type=linux&os_arch=x64');
    assert.match(updateApiUrl(''), /c=0&/);
});

test('parseUpdateResponse — the real answer shape; a foreign download host / bad checksum is refused', () => {
    const a = fakeAppImage('new');
    const r = parseUpdateResponse(apiAnswer(a, fakeAppImage('old')));
    assert.equal(r.ok, true);
    assert.equal(r.latest.version, '0.0.44-20683');
    assert.equal(r.latest.sha256, sha(a)); // lower-cased
    assert.equal(r.current.version, '0.0.42-19990');
    const evil = JSON.parse(apiAnswer(a, a));
    evil.latest_build.linux.download = 'https://evil.example/rpcs3.AppImage';
    assert.equal(parseUpdateResponse(JSON.stringify(evil)).ok, false);
    const bad = JSON.parse(apiAnswer(a, a));
    bad.latest_build.linux.checksum = 'xyz';
    assert.equal(parseUpdateResponse(JSON.stringify(bad)).ok, false);
    assert.equal(parseUpdateResponse('<html>').ok, false);
});

test('isAppImageHeader — ELF + AI\\x02; a plain ELF is not', () => {
    assert.equal(isAppImageHeader(fakeAppImage('x')), true);
    assert.equal(isAppImageHeader(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0])), false);
});

test('disableStartupCheck — adds / flips checkUpdateStart in [Meta] in QSettings style, the rest untouched', () => {
    const src = '[Meta]\nattachCommandLine=false\nuseRichPresence=true\n\n[main_window]\nguiVolume=1\n';
    const r = disableStartupCheck(src);
    assert.equal(r.changed, true);
    assert.equal(r.text, '[Meta]\nattachCommandLine=false\nuseRichPresence=true\ncheckUpdateStart=false\n\n[main_window]\nguiVolume=1\n');
    assert.equal(disableStartupCheck(r.text).changed, false);
    assert.equal(disableStartupCheck('[Meta]\ncheckUpdateStart=true\n').text, '[Meta]\ncheckUpdateStart=false\n');
    assert.match(disableStartupCheck('[Other]\na=1\n').text, /\[Meta\]\ncheckUpdateStart=false/);
});

function setup({ local, latest, served = latest, guiIni = '[Meta]\nuseRichPresence=true\n' }) {
    const home = tmpDir('gl-rpcs3-home-');
    const bin = path.join(home, '.local', 'bin');
    fs.mkdirSync(bin, { recursive: true });
    const exe = path.join(bin, 'rpcs3');
    fs.writeFileSync(exe, local, { mode: 0o755 });
    writeFile(home, '.cache/rpcs3/RPCS3.log', 'RPCS3 v0.0.42-19990-41f0ecc1 Alpha | master\n');
    if (guiIni !== null) writeFile(home, '.config/rpcs3/GuiConfigs/CurrentSettings.ini', guiIni);
    const downloads = [];
    const download = async (url, dest, opts = {}) => {
        downloads.push(url);
        const body = url.startsWith('https://update.rpcs3.net/') ? apiAnswer(latest, local) : served;
        if (opts.onProgress) opts.onProgress(Math.floor(body.length / 2), 0); // a server without Content-Length: the API's size counts
        fs.writeFileSync(dest, body);
        return { ok: true, status: 200 };
    };
    const log = Object.assign(() => {}, { warn: () => {} });
    const updater = createRpcs3Updater({ log, download, home, envPath: bin });
    return { home, exe, downloads, updater };
}

const ctx = (over = {}) => ({ launcher: { id: 'rpcs3', cmd: 'rpcs3' }, signal: new AbortController().signal, isRunning: async () => false, ...over });

test('run — newer build: downloaded, verified, swapped; the old one kept as .bak; the startup question turned off', async () => {
    const local = fakeAppImage('old build');
    const latest = fakeAppImage('new build!');
    const { home, exe, updater } = setup({ local, latest });
    const r = await updater.run(ctx());
    assert.deepEqual(r, { status: 'updated', from: '0.0.42-19990', to: '0.0.44-20683' });
    assert.deepEqual(fs.readFileSync(exe), latest);
    assert.equal(fs.statSync(exe).mode & 0o777, 0o755);
    assert.deepEqual(fs.readFileSync(`${exe}${BACKUP_SUFFIX}`), local);
    assert.deepEqual(fs.readdirSync(path.dirname(exe)).sort(), ['rpcs3', `rpcs3${BACKUP_SUFFIX}`]); // no download leftovers
    assert.match(fs.readFileSync(path.join(home, '.config/rpcs3/GuiConfigs/CurrentSettings.ini'), 'utf8'), /^checkUpdateStart=false$/m);
});

test('run — the local file already matches the latest sha256: up to date, nothing downloaded besides the API', async () => {
    const same = fakeAppImage('same');
    const { downloads, updater } = setup({ local: same, latest: same });
    assert.deepEqual(await updater.run(ctx()), { status: 'up-to-date', to: '0.0.44-20683' });
    assert.equal(downloads.length, 1);
});

test('run — a checksum mismatch of the download leaves the old AppImage in place', async () => {
    const local = fakeAppImage('old');
    // The downloader serves different bytes than the API announced.
    const { exe, updater } = setup({ local, latest: fakeAppImage('new'), served: fakeAppImage('tampered') });
    const r = await updater.run(ctx());
    assert.equal(r.status, 'failed');
    assert.deepEqual(fs.readFileSync(exe), local);
});

test('run — skipped: RPCS3 running / not an AppImage / not found; the GUI settings are not touched while it runs', async () => {
    const { home, updater } = setup({ local: fakeAppImage('a'), latest: fakeAppImage('b') });
    assert.deepEqual(await updater.run(ctx({ isRunning: async () => true })), { status: 'skipped', reason: 'running' });
    assert.doesNotMatch(fs.readFileSync(path.join(home, '.config/rpcs3/GuiConfigs/CurrentSettings.ini'), 'utf8'), /checkUpdateStart/);

    const plain = setup({ local: Buffer.from('#!/bin/sh\nexec rpcs3\n'), latest: fakeAppImage('b') });
    assert.deepEqual(await plain.updater.run(ctx()), { status: 'skipped', reason: 'not-appimage' });

    assert.deepEqual(await updater.run(ctx({ launcher: { id: 'rpcs3', cmd: 'no-such-rpcs3' } })), { status: 'skipped', reason: 'not-found' });
});

test('run — an aborted signal: cancelled, the AppImage untouched', async () => {
    const local = fakeAppImage('old');
    const { exe, updater } = setup({ local, latest: fakeAppImage('new') });
    const ac = new AbortController();
    ac.abort();
    assert.deepEqual(await updater.run(ctx({ signal: ac.signal })), { status: 'cancelled' });
    assert.deepEqual(fs.readFileSync(exe), local);
});

test('run — `onProgress` gets the AppImage download\'s % (by the API\'s size), never the API query\'s', async () => {
    const local = fakeAppImage('old build');
    const latest = fakeAppImage('new build!');
    const { updater } = setup({ local, latest });
    const pcts = [];
    assert.equal((await updater.run(ctx({ onProgress: (p) => pcts.push(p) }))).status, 'updated');
    assert.deepEqual(pcts, [(Math.floor(latest.length / 2) / latest.length) * 100]);
    const same = fakeAppImage('same');
    const none = [];
    await setup({ local: same, latest: same }).updater.run(ctx({ onProgress: (p) => none.push(p) }));
    assert.deepEqual(none, []);
});
