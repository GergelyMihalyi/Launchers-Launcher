'use strict';

// lib/ipc/retroarch-covers-ipc.js — the channels of the RetroArch launcher menu's "Download missing covers" page.

const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeIpcMain, fakeLog } = require('../helpers/ipc.js');
const { tmpDir } = require('../helpers/fs.js');
const { registerRetroarchCoversIpc } = require('../../lib/ipc/retroarch-covers-ipc.js');

const NES = 'Nintendo - Nintendo Entertainment System';

function setup({ downloadOn = true } = {}) {
    const ipcMain = fakeIpcMain();
    const sent = [];
    const loads = [];
    registerRetroarchCoversIpc({
        ipcMain,
        log: fakeLog(),
        safeList: async (label, fn) => ({ ok: true, items: await fn() }),
        sendToRenderer: (ch, data) => sent.push({ ch, data }),
        prefs: { getCoverDownload: () => downloadOn },
        downloadFile: async () => false,
        thumbIndex: { lookup: async () => null },
        retroarchConfigRoot: () => tmpDir('gl-racov-'),
        loadGames: async (id) => { loads.push(id); return [{ system: NES, games: [{ label: 'Contra (USA)', path: '/n/c.nes' }] }]; },
        invalidateGameSource: () => {},
    });
    return { ipcMain, sent, loads };
}

test('the channels; the plan reads the retroAll scan and carries the switch + the job state', async () => {
    const t = setup({ downloadOn: false });
    assert.deepEqual(t.ipcMain.channels(), [
        'cancel-retroarch-covers', 'estimate-retroarch-covers', 'get-retroarch-cover-plan', 'start-retroarch-covers',
    ]);
    const plan = await t.ipcMain.invoke('get-retroarch-cover-plan');
    assert.deepEqual(plan, {
        ok: true, items: [{ system: NES, games: 1, missing: 1 }], downloadOn: false, job: { current: null, queue: [], finished: null },
    });
    assert.deepEqual(t.loads, ['retroAll']);
});

test('a system name from the renderer must be one folder name', async () => {
    const t = setup();
    assert.deepEqual(await t.ipcMain.invoke('estimate-retroarch-covers', '../etc'), { ok: false });
    assert.deepEqual(await t.ipcMain.invoke('estimate-retroarch-covers', 42), { ok: false });
    assert.deepEqual(await t.ipcMain.invoke('estimate-retroarch-covers', NES),
        { ok: true, system: NES, known: false, missing: 1, available: 0, bytes: 0 });
    t.ipcMain.send('start-retroarch-covers', 'a/b');
    await new Promise((r) => setImmediate(r));
    assert.equal(t.sent.length, 0, 'a bad name starts nothing');
});

test('requireDeps — a missing dependency throws at construction', () => {
    assert.throws(() => registerRetroarchCoversIpc({ ipcMain: fakeIpcMain() }), /missing deps/);
});
