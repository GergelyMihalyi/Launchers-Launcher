'use strict';

// lib/bug-report/bug-report.js — assembling and writing the bug-report package.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const { writeBugReport, readTail, osPrettyName } = require('../../lib/bug-report/bug-report.js');
const { listZipEntriesFromFile, extractZipEntry } = require('../../lib/launchers/shared/zip-reader.js');

const IDENTITY = { home: '/home/alice', user: 'alice', host: 'alice-pc' };
const NOW = new Date(2026, 11, 4, 16, 20, 31);

function readZip(file) {
    const buf = fs.readFileSync(file);
    /** @type {Record<string, string>} */
    const out = {};
    for (const e of listZipEntriesFromFile(file)) out[e.name] = extractZipEntry(buf, e).toString('utf8');
    return out;
}

function setup() {
    const dir = tmpDir('gl-bugreport-');
    const logFile = path.join(dir, 'launchers-launcher.log');
    writeFile(dir, 'launchers-launcher.log.1', '[t] older line\n[t] Wi-Fi connect: ssid="Alice Home" (with password)\n'
        + '[t] Wi-Fi connect error (ssid="Alice Home"): Error: Secrets were required for \'Alice Home\'\n');
    writeFile(dir, 'launchers-launcher.log', '[t] scan /home/alice/roms\n[t] bt connect AA:BB:CC:DD:EE:FF (Bob)\n');
    writeFile(dir, 'launchers-launcher-watcher.log', '[t] watcher on alice-pc\n');
    return { dir, logFile, extraLogs: [path.join(dir, 'launchers-launcher-watcher.log'), path.join(dir, 'missing.log')] };
}

test('the package: README, diagnostics, filtered config, the logs — all redacted', async () => {
    const { dir, logFile, extraLogs } = setup();
    const res = await writeBugReport({
        logFile, extraLogs, destDir: dir, now: NOW, identity: IDENTITY,
        osRelease: 'NAME="Fedora Linux"\nPRETTY_NAME="Fedora Linux 45 (KDE Plasma)"\n',
        config: { language: 'hu', melondsRomDirs: ['/home/alice/nds'], favoriteGames: [1, 2, 3], btDeviceNames: { 'AA:BB:CC:DD:EE:FF': 'Bob' } },
        diagnostics: { app: { version: '1.2.3' }, devices: { headsets: { ok: true, items: [{ name: 'Bob', mac: 'AA:BB:CC:DD:EE:FF' }] } } },
    });
    assert.equal(res.ok, true);
    assert.equal(path.basename(res.file), 'launchers-launcher-bug-report-2026-12-04_162031.zip');
    assert.equal(fs.statSync(res.file).mode & 0o777, 0o600, 'only the user can read it until they attach it');
    const zip = readZip(res.file);
    assert.deepEqual(Object.keys(zip), [
        'README.txt', 'diagnostics.json', 'config.json',
        'logs/launchers-launcher.log.1', 'logs/launchers-launcher.log', 'logs/launchers-launcher-watcher.log',
    ]);
    assert.match(zip['README.txt'], /^Launchers Launcher — bug report package\nVersion 1\.2\.3, created 2026-/);

    const diag = JSON.parse(zip['diagnostics.json']);
    assert.equal(diag.format, 'launchers-launcher-bug-report');
    assert.equal(diag.system.os, 'Fedora Linux 45 (KDE Plasma)');
    assert.equal(diag.app.version, '1.2.3');
    assert.deepEqual(diag.devices.headsets.items, [{ name: '<device-name>', mac: diag.devices.headsets.items[0].mac }]);
    assert.match(diag.devices.headsets.items[0].mac, /^<mac:[0-9a-f]{4}>$/);

    const cfg = JSON.parse(zip['config.json']);
    assert.deepEqual(cfg.values, { language: 'hu', melondsRomDirs: ['~/nds'] });
    assert.deepEqual(cfg.counts, { favoriteGames: 3, btDeviceNames: 1 });

    const all = Object.values(zip).join('\n');
    for (const secret of ['/home/alice', 'alice-pc', 'AA:BB:CC:DD:EE:FF', 'Bob', 'Alice Home']) assert.ok(!all.includes(secret), `still in the package: ${secret}`);
    assert.match(zip['logs/launchers-launcher.log'], /^\[t\] scan ~\/roms\n\[t\] bt connect <mac:[0-9a-f]{4}> \(<device-name>\)\n$/);
    assert.equal(zip['logs/launchers-launcher-watcher.log'], '[t] watcher on <host>\n');
    assert.match(zip['logs/launchers-launcher.log.1'], /ssid="(<wifi:[0-9a-f]{4}>)" .*\n.*\(ssid="\1"\): Error: Secrets were required for '\1'/s,
        'a Wi-Fi name the log marks is hidden everywhere, the nmcli error line included');
});

test('cannot write (no such folder) → { ok: false }, never throws', async () => {
    const { dir, logFile } = setup();
    const res = await writeBugReport({ logFile, destDir: path.join(dir, 'nope'), config: {}, diagnostics: {}, identity: IDENTITY, osRelease: '' });
    assert.equal(res.ok, false);
    assert.match(res.error, /ENOENT/);
});

test('readTail — the whole small file; a big one from a whole line, with a note; missing → null', async () => {
    const dir = tmpDir('gl-tail-');
    const f = writeFile(dir, 'a.log', 'first line\nsecond line\nthird line\n');
    assert.equal(await readTail(f), 'first line\nsecond line\nthird line\n');
    const tail = await readTail(f, 15);
    assert.match(tail, /^\[… the first 0 KB of this log were left out\]\nthird line\n$/);
    assert.equal(await readTail(path.join(dir, 'none.log')), null);
});

test('osPrettyName — PRETTY_NAME, else NAME + VERSION_ID, else null', () => {
    assert.equal(osPrettyName('PRETTY_NAME="Debian GNU/Linux 13 (trixie)"\nNAME="Debian"'), 'Debian GNU/Linux 13 (trixie)');
    assert.equal(osPrettyName("NAME='Arch Linux'\nVERSION_ID=rolling"), 'Arch Linux rolling');
    assert.equal(osPrettyName(''), null);
});
