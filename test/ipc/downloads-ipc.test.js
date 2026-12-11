'use strict';

// lib/ipc/downloads-ipc.js — the download activity's composition: the net.js observer it installs (attribution by the target folder,
// the launcher's name / icon from the added list or the catalog), the `get-download-activity` query, the throttled push.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeIpcMain, fakeLog } = require('../helpers/ipc.js');
const { registerDownloadsIpc } = require('../../lib/ipc/downloads-ipc.js');
const { DOWNLOAD_SHOW_DELAY_MS, DOWNLOAD_PUSH_THROTTLE_MS } = require('../../lib/timings.js');

const coversRoot = '/home/u/.local/share/launchers-launcher/covers';

function setup(t, over = {}) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const ipcMain = fakeIpcMain();
    const sent = [];
    let observer = null;
    const downloads = registerDownloadsIpc({
        ipcMain, log: fakeLog(), coversRoot,
        sendToRenderer: (ch, payload) => sent.push([ch, payload]),
        setDownloadObserver: (fn) => { observer = fn; },
        getLaunchers: () => [{ id: 'duckstation', name: 'DuckStation', icon: 'file:///icons/ds.png' }],
        launcherCatalog: [{ id: 'dolphin', name: 'Dolphin', icon: 'assets/icons/dolphin.svg' }],
        retroarchConfigRoot: () => '/home/u/.config/retroarch',
        emulatorSources: { dolphin: { metadata: { gametdb: { db: 'wiitdb' } } } },
        ...over,
    });
    const tick = (ms) => { for (let left = ms; left > 0; left -= 10) t.mock.timers.tick(Math.min(10, left)); };
    return { ipcMain, sent, downloads, observer: () => observer, tick };
}

test('installs the net.js observer: a cover / a GameTDB database joins its launcher\'s chip, named from the list / the catalog', async (t) => {
    const { ipcMain, sent, observer, tick } = setup(t);
    assert.equal(typeof observer(), 'function');
    assert.equal(observer()('https://x', '/tmp/rpcs3-api.json'), null, 'not a launcher\'s folder');
    const cover = observer()('https://x', path.join(coversRoot, 'duckstation', 'SLUS-1.png'));
    const db = observer()('https://x', path.join(coversRoot, 'gametdb', 'wiitdb.zip'));
    tick(DOWNLOAD_SHOW_DELAY_MS + DOWNLOAD_PUSH_THROTTLE_MS);
    const items = sent[sent.length - 1];
    assert.equal(items[0], 'download-activity-changed');
    assert.deepEqual(items[1].items.map((it) => [it.id, it.kind, it.name, it.icon]), [
        ['dolphin', 'details', 'Dolphin', 'assets/icons/dolphin.svg'],
        ['duckstation', 'covers', 'DuckStation', 'file:///icons/ds.png'],
    ]);
    assert.deepEqual(await ipcMain.invoke('get-download-activity'), { ok: true, items: items[1].items });
    cover.end(true);
    db.end(true);
});

test('the returned activity takes the explicit jobs of the other domains', async (t) => {
    const { ipcMain, downloads, tick } = setup(t);
    const job = downloads.begin('dolphin', 'install', { pct: 12 });
    tick(DOWNLOAD_SHOW_DELAY_MS + 10);
    const res = await ipcMain.invoke('get-download-activity');
    assert.deepEqual(res.items.map((it) => [it.id, it.kind, it.pct, it.state]), [['dolphin', 'install', 12, 'active']]);
    job.end(true);
});

test('a missing dependency throws at construction', () => {
    assert.throws(() => registerDownloadsIpc({ ipcMain: fakeIpcMain() }), /registerDownloadsIpc/);
});
