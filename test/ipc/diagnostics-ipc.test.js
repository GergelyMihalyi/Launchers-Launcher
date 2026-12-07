'use strict';

// lib/ipc/diagnostics-ipc.js — Log + Diagnostics channels.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { tmpDir } = require('../helpers/fs.js');
const { fakeIpcMain, fakeLog } = require('../helpers/ipc.js');
const { registerDiagnosticsIpc, defaultExtraLogs } = require('../../lib/ipc/diagnostics-ipc.js');
const { listZipEntriesFromFile, extractZipEntry } = require('../../lib/launchers/shared/zip-reader.js');

async function safeList(label, fn) {
    try { return { ok: true, items: await fn() }; } catch { return { ok: false, items: [] }; }
}

function setup(over = {}) {
    const ipcMain = fakeIpcMain();
    const log = fakeLog();
    const dir = tmpDir('gl-diag-');
    const logFile = path.join(dir, 'launchers-launcher.log');
    const marks = [];
    const hostInstall = [];
    registerDiagnosticsIpc({
        ipcMain, log, safeList, logFile, extraLogs: [], exportHeader: 'GL test',
        config: { getAll: () => ({ language: 'en', usage: { a: {}, b: {} }, mainController: { mac: 'AA:BB:CC:DD:EE:FF' } }) },
        startupTimeline: { mark: (n) => { marks.push(n); return true; }, list: () => [{ name: 'appReady', ms: 1 }] },
        appInfo: () => ({ version: '1.2.3', gpu: 'enabled' }),
        onHostInstall: (a) => hostInstall.push(a),
        selftest: { checkCommands: async () => [{ cmd: 'pactl', ok: true }] },
        ...over,
    });
    return { ipcMain, log, logFile, marks, hostInstall };
}

test('registers the expected channels', () => {
    const { ipcMain } = setup();
    assert.deepEqual(ipcMain.channels(), [
        'export-bug-report', 'export-log', 'get-app-info', 'get-selftest', 'get-startup-timeline', 'install-host-packages',
        'log-client-error', 'read-log', 'startup-mark',
    ]);
});

test('read-log — no log → ok + empty; there is → leveled lines', async () => {
    const { ipcMain, logFile } = setup();
    assert.deepEqual(await ipcMain.invoke('read-log'), { ok: true, items: [] });
    fs.writeFileSync(logFile, '[t] indul\n[t] ERROR baj\n');
    const res = await ipcMain.invoke('read-log');
    assert.equal(res.ok, true);
    assert.deepEqual(res.items.map((i) => i.level), ['info', 'error']);
});

test('get-app-info — the Electron-dependent part + the format alert', () => {
    const info = setup().ipcMain.invoke('get-app-info');
    assert.equal(info.version, '1.2.3');
    assert.ok('formatDrift' in info);
});

test('startup-mark — launchersRendered logs the timeline', () => {
    const { ipcMain, marks, log } = setup();
    ipcMain.send('startup-mark', 'launchersRendered');
    assert.deepEqual(marks, ['launchersRendered']);
    assert.match(log.lines.join('\n'), /\[startup\]/);
});

test('log-client-error — logs as an ERROR line', () => {
    const { ipcMain, log } = setup();
    ipcMain.send('log-client-error', { context: 'x', message: 'y' });
    assert.match(log.lines[0], /^ERROR \[renderer\]/);
});

test('install-host-packages — the foreground guard pauses during the install; exception → install-failed', async () => {
    const ok = setup({ hostPackages: { installMissingCommands: async () => ({ ok: true }) } });
    assert.deepEqual(await ok.ipcMain.invoke('install-host-packages'), { ok: true });
    assert.deepEqual(ok.hostInstall, [true, false]);
    const bad = setup({ hostPackages: { installMissingCommands: async () => { throw new Error('boom'); } } });
    const res = await bad.ipcMain.invoke('install-host-packages');
    assert.equal(res.error, 'install-failed');
    assert.deepEqual(bad.hostInstall, [true, false]);
});

test('the extra logs default to the watcher and BT-trigger logs next to the main one', () => {
    assert.deepEqual(defaultExtraLogs().map((f) => path.basename(f)), ['launchers-launcher-watcher.log', 'launchers-launcher-bt-trigger.log']);
});

test('export-log — without a header given, it is built from the app info', async () => {
    const { ipcMain, logFile } = setup({ exportHeader: undefined, appInfo: () => ({ version: '9.9.9', electron: '45.0.0' }) });
    fs.writeFileSync(logFile, '[t] start\n');
    const res = await ipcMain.invoke('export-log');
    assert.equal(res.ok, true);
    assert.match(fs.readFileSync(res.file, 'utf8'), /^Launchers Launcher 9\.9\.9 · Electron 45\.0\.0 · /);
});

test('export-bug-report — a zip in the home folder: the app info, the self-test, the renderer\'s device lists (JSON-checked), the filtered config', async () => {
    const { ipcMain, logFile } = setup();
    fs.writeFileSync(logFile, `[t] start from ${os.homedir()}/games\n`);
    const res = await ipcMain.invoke('export-bug-report', {
        devices: { monitors: { ok: true, items: [{ label: 'DP-1', active: true }] }, bad: () => 1 },
    });
    assert.equal(res.ok, true);
    assert.equal(path.dirname(res.file), os.homedir());
    const zip = fs.readFileSync(res.file);
    const read = (name) => extractZipEntry(zip, listZipEntriesFromFile(res.file).find((e) => e.name === name)).toString('utf8');
    const diag = JSON.parse(read('diagnostics.json'));
    assert.equal(diag.app.version, '1.2.3');
    assert.ok('formatDrift' in diag.app);
    assert.deepEqual(diag.selftest, [{ cmd: 'pactl', ok: true }]);
    assert.deepEqual(diag.devices.monitors.items, [{ label: 'DP-1', active: true }]);
    assert.equal(diag.devices.bad, null, 'a function from the renderer does not get through');
    const cfg = JSON.parse(read('config.json'));
    assert.deepEqual(cfg.counts, { usage: 2 });
    assert.match(cfg.values.mainController.mac, /^<mac:[0-9a-f]{4}>$/);
    assert.equal(read('logs/launchers-launcher.log'), '[t] start from ~/games\n');
});

test('export-bug-report — no payload at all still writes a package', async () => {
    const res = await setup().ipcMain.invoke('export-bug-report');
    assert.equal(res.ok, true);
});
