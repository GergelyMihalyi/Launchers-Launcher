'use strict';

// lib/downloads/download-activity.js — the per-launcher download groups behind the top bar's chips: the show delay, the settle pause,
// the done / failed end, the throttled push. Mocked timers (`t.mock.timers`).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDownloadActivity, launcherLabel } = require('../../lib/downloads/download-activity.js');
const {
    DOWNLOAD_SHOW_DELAY_MS, DOWNLOAD_SETTLE_MS, DOWNLOAD_PUSH_THROTTLE_MS, DOWNLOAD_DONE_SHOW_MS, DOWNLOAD_FAILED_SHOW_MS,
} = require('../../lib/timings.js');

function setup(t, { owners = {} } = {}) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const pushes = [];
    const activity = createDownloadActivity({
        onChange: (items) => pushes.push(items),
        labelOf: (id) => ({ name: id.toUpperCase(), icon: `assets/icons/${id}.svg`, ...(id === 'retroarch' ? { accent: '#123456' } : {}) }),
        ownerOf: (dest) => owners[dest] || null,
    });
    // In small steps: a mocked timer set from inside a callback counts from the END of one big tick, not from when it was set.
    const tick = (ms) => { for (let left = ms; left > 0; left -= 10) t.mock.timers.tick(Math.min(10, left)); };
    const last = () => pushes[pushes.length - 1];
    return { activity, pushes, tick, last };
}

test('a download shorter than the show delay never shows — no push at all', (t) => {
    const { activity, pushes, tick } = setup(t, { owners: { '/c/x.png': { launcherId: 'pcsx2', kind: 'covers' } } });
    const job = activity.observe('https://x', '/c/x.png');
    tick(DOWNLOAD_SHOW_DELAY_MS - 100);
    job.end(true);
    tick(DOWNLOAD_SETTLE_MS + DOWNLOAD_SHOW_DELAY_MS + DOWNLOAD_PUSH_THROTTLE_MS);
    assert.deepEqual(pushes, []);
    assert.deepEqual(activity.snapshot(), []);
});

test('an install: shown after the delay with its %, the progress follows, done = 100 % for a moment, then gone', (t) => {
    const { activity, tick, last } = setup(t);
    const job = activity.begin('retroarch', 'install', { pct: 0 });
    tick(DOWNLOAD_SHOW_DELAY_MS + DOWNLOAD_PUSH_THROTTLE_MS);
    assert.deepEqual(last(), [{ id: 'retroarch', kind: 'install', name: 'RETROARCH', icon: 'assets/icons/retroarch.svg', accent: '#123456', pct: 0, state: 'active' }]);
    job.progress(42.7);
    tick(DOWNLOAD_PUSH_THROTTLE_MS);
    assert.equal(last()[0].pct, 42);
    job.end(true);
    tick(DOWNLOAD_PUSH_THROTTLE_MS);
    assert.deepEqual([last()[0].state, last()[0].pct], ['done', 100], 'an explicit job ends at once, no settle pause');
    tick(DOWNLOAD_DONE_SHOW_MS + DOWNLOAD_PUSH_THROTTLE_MS);
    assert.deepEqual(last(), []);
});

test('a failed install stays in the failed state longer; a second end() is ignored', (t) => {
    const { activity, tick, last } = setup(t);
    const job = activity.begin('heroic', 'install', { pct: 0 });
    tick(DOWNLOAD_SHOW_DELAY_MS + 50);
    job.progress(30);
    job.end(false);
    job.end(true);
    tick(DOWNLOAD_PUSH_THROTTLE_MS);
    assert.deepEqual([last()[0].state, last()[0].pct], ['failed', 30]);
    tick(DOWNLOAD_DONE_SHOW_MS + DOWNLOAD_PUSH_THROTTLE_MS);
    assert.equal(last().length, 1, 'still shown after the done time');
    tick(DOWNLOAD_FAILED_SHOW_MS - DOWNLOAD_DONE_SHOW_MS);
    assert.deepEqual(last(), []);
});

test('a series of downloads with short gaps is ONE chip with a sliding bar (no %), ending after the settle pause', (t) => {
    const owners = {};
    for (let i = 0; i < 5; i++) owners[`/c/${i}.png`] = { launcherId: 'duckstation', kind: 'covers' };
    const { activity, tick, last, pushes } = setup(t, { owners });
    for (let i = 0; i < 5; i++) {
        const job = activity.observe('https://x', `/c/${i}.png`);
        job.progress(50, 100);
        tick(300);
        job.end(i !== 2); // a missing cover is not a failure of the chip
        tick(DOWNLOAD_SETTLE_MS - 500);
    }
    assert.ok(pushes.length >= 1);
    assert.deepEqual(last(), [{ id: 'duckstation', kind: 'covers', name: 'DUCKSTATION', icon: 'assets/icons/duckstation.svg', accent: '', pct: null, state: 'active' }]);
    tick(500 + DOWNLOAD_PUSH_THROTTLE_MS);
    assert.equal(last()[0].state, 'done');
    tick(DOWNLOAD_DONE_SHOW_MS + DOWNLOAD_PUSH_THROTTLE_MS);
    assert.deepEqual(last(), []);
});

test('one large file keeps its byte % (also through the settle pause); a download nobody owns is not tracked', (t) => {
    const { activity, tick, last } = setup(t, { owners: { '/c/wiitdb.zip': { launcherId: 'dolphin', kind: 'details' } } });
    assert.equal(activity.observe('https://x', '/tmp/other.json'), null);
    const job = activity.observe('https://x', '/c/wiitdb.zip');
    job.progress(1, 0); // no Content-Length: no %
    tick(DOWNLOAD_SHOW_DELAY_MS + DOWNLOAD_PUSH_THROTTLE_MS);
    assert.equal(last()[0].pct, null);
    job.progress(3, 4);
    tick(DOWNLOAD_PUSH_THROTTLE_MS);
    assert.deepEqual([last()[0].kind, last()[0].pct], ['details', 75]);
    job.end(true);
    tick(DOWNLOAD_PUSH_THROTTLE_MS);
    assert.deepEqual([last()[0].state, last()[0].pct], ['active', 75]);
});

test('the order: installs and updates before game data; one chip per launcher, its kind the most important running one', (t) => {
    const { activity, tick, last } = setup(t, { owners: { '/c/a.png': { launcherId: 'pcsx2', kind: 'covers' } } });
    const covers = activity.observe('https://x', '/c/a.png');
    const update = activity.begin('rpcs3', 'update');
    const install = activity.begin('pcsx2', 'install', { pct: 10 });
    tick(DOWNLOAD_SHOW_DELAY_MS + DOWNLOAD_PUSH_THROTTLE_MS);
    assert.deepEqual(last().map((it) => [it.id, it.kind, it.pct]), [['pcsx2', 'install', null], ['rpcs3', 'update', null]]);
    install.end(true);
    tick(DOWNLOAD_PUSH_THROTTLE_MS);
    assert.deepEqual(last().map((it) => [it.id, it.kind]), [['rpcs3', 'update'], ['pcsx2', 'covers']]);
    covers.end(true);
    update.end(true);
});

test('a new download of a finishing launcher brings its chip back to work', (t) => {
    const { activity, tick, last } = setup(t);
    const first = activity.begin('steam', 'update');
    tick(DOWNLOAD_SHOW_DELAY_MS + 50);
    first.end(false);
    tick(DOWNLOAD_PUSH_THROTTLE_MS);
    assert.equal(last()[0].state, 'failed');
    const again = activity.begin('steam', 'install', { pct: 5 });
    tick(DOWNLOAD_PUSH_THROTTLE_MS);
    assert.deepEqual([last()[0].state, last()[0].kind, last()[0].pct], ['active', 'install', 5]);
    tick(DOWNLOAD_FAILED_SHOW_MS * 2);
    assert.equal(last().length, 1, 'the old end timer does not drop the running chip');
    again.end(true);
});

test('begin() with a bad launcher id / kind is a no-op job; labelOf throwing falls back to the id', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const pushes = [];
    const activity = createDownloadActivity({ onChange: (i) => pushes.push(i), labelOf: () => { throw new Error('x'); }, ownerOf: () => null });
    activity.begin('', 'install').end(false);
    activity.begin('x', /** @type {any} */ ('nope')).progress(5);
    const job = activity.begin('cemu', 'update');
    for (let i = 0; i < DOWNLOAD_SHOW_DELAY_MS + DOWNLOAD_PUSH_THROTTLE_MS; i += 10) t.mock.timers.tick(10);
    assert.deepEqual(pushes[pushes.length - 1].map((it) => [it.id, it.name, it.icon]), [['cemu', 'cemu', '']]);
    job.end(true);
});

test('launcherLabel — the added launcher\'s own name / icon / accent, else the catalog entry\'s, else the bare id', () => {
    const launchers = [{ id: 'retroarch', name: 'My RA', icon: 'file:///x/ra.png', accent: '#111111' }, { id: 'pcsx2', name: '', icon: '' }];
    const catalog = [
        { id: 'pcsx2', name: 'PCSX2', icon: 'assets/icons/pcsx2.svg', accent: '#222222' },
        { id: 'retroarch', name: 'RetroArch', icon: 'assets/icons/retroarch.svg', accent: '#333333' },
    ];
    assert.deepEqual(launcherLabel('retroarch', launchers, catalog), { name: 'My RA', icon: 'file:///x/ra.png', accent: '#111111' });
    assert.deepEqual(launcherLabel('pcsx2', launchers, catalog), { name: 'PCSX2', icon: 'assets/icons/pcsx2.svg', accent: '#222222' });
    assert.deepEqual(launcherLabel('ghost', launchers, null), { name: 'ghost', icon: '', accent: '' });
});
