'use strict';

// lib/games/emulator-lists.js — the registry emulators' list + lazy network cover bodies on their own (the wiring through
// `GAME_LOADERS` and the manual cover override on disk: test/ipc/games-ipc.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createEmulatorLists } = require('../../lib/games/emulator-lists.js');
const { EMULATOR_REGISTRY } = require('../../shared/launcher-registry.js');

const safeList = async (label, fn) => {
    try { return { ok: true, items: await fn() }; } catch (err) { return { ok: false, items: [], label }; }
};

function makeLists({ rows = {}, coverDownload = true, ensureCovers } = {}) {
    const calls = { load: [], invalidate: [], ensure: [] };
    const loaders = Object.fromEntries(EMULATOR_REGISTRY.map((e) => [e.id, {
        load: async () => { calls.load.push(e.id); return rows[e.id] || []; },
        invalidate: () => calls.invalidate.push(e.id),
    }]));
    const emulatorSources = {
        pcsx2: {
            ensureCovers: ensureCovers || (async (adapted) => {
                calls.ensure.push(adapted.map((a) => a.params.serial));
                for (const a of adapted) a.cover = `/covers/${a.params.serial}.png`;
            }),
        },
    };
    const lists = createEmulatorLists({
        loaders, emulatorSources, safeList, prefs: { getCoverDownload: () => coverDownload }, downloadFile: async () => true,
        log: () => {}, maxCoverIds: 2,
    });
    return { lists, calls };
}

test('listEmulatorGames — the source\'s loader; an unknown / inherited source: ok:false without a loader call', async () => {
    const { lists, calls } = makeLists({ rows: { cemu: [{ id: 'a', name: 'A', cover: null }] } });
    assert.deepEqual(await lists.listEmulatorGames({ source: 'cemu' }), { ok: true, items: [{ id: 'a', name: 'A', cover: null }] });
    for (const payload of [{ source: 'nope' }, { source: 'toString' }, null]) {
        assert.deepEqual(await lists.listEmulatorGames(payload), { ok: false, items: [] });
    }
    assert.deepEqual(calls.load, ['cemu']);
});

test('ensureEmulatorCovers — only the requested rows still missing a cover (capped), then the source\'s cache is cleared', async () => {
    const { lists, calls } = makeLists({
        rows: {
            pcsx2: [
                { id: 'a', serial: 'SLUS-1', cover: null },
                { id: 'b', serial: 'SLUS-2', cover: '/has.png' },
                { id: 'c', serial: null, cover: null },
                { id: 'd', serial: 'SLUS-4', cover: null },
            ],
        },
    });
    const res = await lists.ensureEmulatorCovers({ source: 'pcsx2', ids: ['a', 'b', 'd'] });
    assert.deepEqual(res, { ok: true, items: [{ id: 'a', cover: '/covers/SLUS-1.png' }] }, 'the third id is over the cap');
    assert.deepEqual(calls.ensure, [['SLUS-1']]);
    assert.deepEqual(calls.invalidate, ['pcsx2']);
});

test('ensureEmulatorCovers — covers off / no ids / nothing downloaded: no cache clear; a local-cover source: ok:false', async () => {
    const off = makeLists({ coverDownload: false, rows: { pcsx2: [{ id: 'a', serial: 'S', cover: null }] } });
    assert.deepEqual(await off.lists.ensureEmulatorCovers({ source: 'pcsx2', ids: ['a'] }), { ok: true, items: [] });
    assert.deepEqual(off.calls.load, []);
    const none = makeLists({ rows: { pcsx2: [{ id: 'a', serial: 'S', cover: null }] }, ensureCovers: async () => {} });
    assert.deepEqual(await none.lists.ensureEmulatorCovers({ source: 'pcsx2', ids: [] }), { ok: true, items: [] });
    assert.deepEqual(await none.lists.ensureEmulatorCovers({ source: 'pcsx2', ids: ['a'] }), { ok: true, items: [] });
    assert.deepEqual(none.calls.invalidate, []);
    assert.deepEqual(await none.lists.ensureEmulatorCovers({ source: 'cemu', ids: ['a'] }), { ok: false, items: [] });
});
