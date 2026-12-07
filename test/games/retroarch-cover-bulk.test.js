'use strict';

// lib/games/retroarch-cover-bulk.js — the RetroArch launcher menu's "Download missing covers": plan, estimate, the background job.
// A fake listing + download, no network.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers/fs.js');
const { createRetroarchCoverBulk, missingItems, availableItems } = require('../../lib/games/retroarch-cover-bulk.js');
const { buildThumbLookup } = require('../../lib/launchers/shared/libretro-thumb-match.js');
const { retroarchThumbnailPath, isSystemDirName } = require('../../lib/launchers/retroarch-library.js');

const NES = 'Nintendo - Nintendo Entertainment System';
const SNES = 'Nintendo - Super Nintendo Entertainment System';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

function listing(sizes) {
    return { lookup: buildThumbLookup(Object.keys(sizes)), sizes: new Map(Object.entries(sizes)) };
}

const GROUPS = [
    {
        system: NES, games: [
            { label: '1942 (Japan, USA) (Capcom)', path: '/n/1942 (Japan, USA) (En).nes' },
            { label: '1942 (Japan, USA) (Capcom)', path: '/copy/1942.nes' },
            { label: 'Contra (USA)', path: '/n/Contra (USA).nes' },
            { label: 'Hack (Unl)', path: '/n/hack.nes' },
        ],
    },
    { system: SNES, games: [{ label: 'F-Zero (USA)', path: '/s/F-Zero (USA).sfc' }] },
];
const LISTINGS = {
    [NES]: listing({ '1942 (Japan, USA) (En)': 600000, 'Contra (USA)': 0 /* a symlink */, 'Other (USA)': 200000 }),
    [SNES]: listing({ 'F-Zero (USA)': 300000 }),
};

function setup({ listings = LISTINGS, downloadOn = true, fail = new Set() } = {}) {
    const root = tmpDir('gl-rabulk-');
    const states = [];
    const asked = [];
    let invalidated = 0;
    const bulk = createRetroarchCoverBulk({
        retroarchConfigRoot: () => root,
        loadAll: async () => GROUPS,
        thumbIndex: { lookup: async (system) => listings[system] || null },
        download: async (url, dest) => {
            asked.push(url);
            if ([...fail].some((f) => url.includes(f))) return false;
            fs.writeFileSync(dest, PNG);
            return true;
        },
        thumbnailPath: retroarchThumbnailPath,
        isSystemDirName,
        downloadOn: () => downloadOn,
        onState: (s) => states.push(s),
        onSystemDone: () => { invalidated += 1; },
        log: () => {},
    });
    // Until the queue has drained — by a deadline, not a tick count: under a loaded parallel test run the job's file I/O can outlast
    // a fixed number of event-loop turns (seen once: the second run's `finished` was still the first one's).
    const idle = async () => {
        const end = Date.now() + 5000;
        while ((bulk.state().current || bulk.state().queue.length) && Date.now() < end) await new Promise((r) => setTimeout(r, 2));
        await new Promise((r) => setImmediate(r));
    };
    return { root, bulk, states, asked, idle, invalidated: () => invalidated };
}

test('missingItems — once per label, only those without a file', () => {
    const present = new Set(['Contra (USA).png']);
    assert.deepEqual(missingItems(GROUPS[0].games, present).map((i) => i.label), ['1942 (Japan, USA) (Capcom)', 'Hack (Unl)']);
    assert.equal(missingItems(GROUPS[0].games, present)[0].romPath, '/n/1942 (Japan, USA) (En).nes', 'the first copy\'s path');
});

test('availableItems — the listed ones with their name; a symlink counts with the average size', () => {
    const items = missingItems(GROUPS[0].games, new Set());
    const out = availableItems(items, LISTINGS[NES]);
    assert.deepEqual(out.items.map((i) => i.name), ['1942 (Japan, USA) (En)', 'Contra (USA)']);
    assert.equal(out.bytes, 600000 + 400000);
});

test('plan — per system the distinct games and the missing ones (a file on disk counts as there)', async () => {
    const t = setup();
    const have = retroarchThumbnailPath(t.root, NES, 'Contra (USA)');
    fs.mkdirSync(path.dirname(have), { recursive: true });
    fs.writeFileSync(have, PNG);
    assert.deepEqual(await t.bulk.plan(), [{ system: NES, games: 3, missing: 2 }, { system: SNES, games: 1, missing: 1 }]);
});

test('estimate — what the listing has of the missing ones; without a listing known: false', async () => {
    const t = setup();
    assert.deepEqual(await t.bulk.estimate(NES), { system: NES, known: true, missing: 3, available: 2, bytes: 1000000 });
    const off = setup({ listings: {} });
    assert.deepEqual(await off.bulk.estimate(NES), { system: NES, known: false, missing: 3, available: 0, bytes: 0 });
});

test('start — downloads the listed covers from the mirror under the label, pushes the state, toasts once (seq)', async () => {
    const t = setup();
    assert.equal(await t.bulk.start(NES), true);
    await t.idle();
    assert.equal(t.asked.length, 2);
    assert.ok(t.asked.every((u) => u.startsWith('https://raw.githubusercontent.com/libretro-thumbnails/')));
    assert.ok(fs.existsSync(retroarchThumbnailPath(t.root, NES, '1942 (Japan, USA) (Capcom)')));
    const last = t.states[t.states.length - 1];
    assert.equal(last.current, null);
    assert.deepEqual(last.finished, { seq: 1, system: NES, got: 2, total: 2, outcome: 'done' });
    assert.equal(t.invalidated(), 1);
    // nothing left → a second run downloads nothing
    await t.bulk.start(NES);
    await t.idle();
    assert.equal(t.asked.length, 2);
    assert.equal(t.bulk.state().finished.seq, 2);
});

test('start(null) — every system with gaps, one after the other; a failed file is counted, not fatal', async () => {
    const t = setup({ fail: new Set(['Contra']) });
    await t.bulk.start(null);
    await t.idle();
    const finished = t.states.map((s) => s.finished).filter(Boolean);
    assert.deepEqual([...new Set(finished.map((f) => `${f.system}:${f.got}/${f.total}`))], [`${NES}:1/2`, `${SNES}:1/1`]);
});

test('start — no listing → noListing, nothing downloaded; the switch off → false', async () => {
    const t = setup({ listings: {} });
    await t.bulk.start(NES);
    await t.idle();
    assert.equal(t.asked.length, 0);
    assert.equal(t.bulk.state().finished.outcome, 'noListing');
    const off = setup({ downloadOn: false });
    assert.equal(await off.bulk.start(NES), false);
    assert.equal(off.states.length, 0);
});

test('cancel — the queue dropped, the running system stops; a new start afterwards runs', async () => {
    const t = setup();
    await t.bulk.start(null);
    t.bulk.cancel();
    await t.idle();
    const outcomes = t.states.map((s) => s.finished).filter(Boolean).map((f) => f.outcome);
    assert.ok(outcomes.includes('cancelled'), outcomes.join());
    assert.ok(!t.states.map((s) => s.finished).filter(Boolean).some((f) => f.system === SNES), 'the queued system never ran');
    await t.bulk.start(SNES);
    await t.idle();
    assert.equal(t.bulk.state().finished.system, SNES);
    assert.equal(t.bulk.state().finished.outcome, 'done');
});
