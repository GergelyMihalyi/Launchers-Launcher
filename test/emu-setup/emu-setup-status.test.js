'use strict';

// lib/emu-setup/emu-setup-status.js — the per-emulator checklist built from the gathered facts.

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildEmuSetupStatus } = require('../../lib/emu-setup/emu-setup-status.js');

const base = {
    launchers: [], romRoot: '/g', folderCounts: {}, unseen: [], bios: {}, seeds: {}, retroSystems: [], ryujinxFirmware: null,
};
const checksOf = (rows, id) => (rows.find((r) => r.id === id) || { checks: [] }).checks;

test('a launcher with nothing to check (Steam) gets no row', () => {
    assert.deepEqual(buildEmuSetupStatus({ ...base, launchers: [{ id: 'steam', name: 'Steam' }] }), []);
});

test('folder — to do without a game folder, info while empty, ok with files', () => {
    const l = [{ id: 'dolphin', name: 'Dolphin' }];
    assert.deepEqual(checksOf(buildEmuSetupStatus({ ...base, launchers: l, romRoot: '' }), 'dolphin'), [{ id: 'folder', state: 'todo' }]);
    assert.deepEqual(checksOf(buildEmuSetupStatus({ ...base, launchers: l }), 'dolphin')[0],
        { id: 'folder', state: 'info', params: { folders: 'gc, wii', files: 0 } });
    assert.equal(checksOf(buildEmuSetupStatus({ ...base, launchers: l, folderCounts: { wii: 2 } }), 'dolphin')[0].state, 'ok');
});

test('access, BIOS, seed — DuckStation', () => {
    const rows = buildEmuSetupStatus({
        ...base,
        launchers: [{ id: 'duckstation', name: 'DuckStation' }],
        folderCounts: { psx: 3 },
        unseen: [{ source: 'duckstation', dir: '/g/psx', visible: false }],
        bios: { duckstation: { systems: {}, keys: {} } },
        seeds: { duckstation: 'pending', pcsx2: 'own' },
    });
    assert.deepEqual(checksOf(rows, 'duckstation').map((c) => `${c.id}:${c.state}`), ['folder:ok', 'access:warn', 'bios:todo', 'seed:info']);
    assert.deepEqual(checksOf(rows, 'duckstation')[2].params, { system: 'PS1', count: 0 });
});

test('keys + firmware — Ryujinx keys are a to-do, Cemu keys only information', () => {
    const rows = buildEmuSetupStatus({
        ...base,
        launchers: [{ id: 'ryujinx', name: 'Ryujinx' }, { id: 'cemu', name: 'Cemu' }],
        bios: { ryujinx: { systems: {}, keys: { 'prod.keys': true, 'title.keys': false } }, cemu: { systems: {}, keys: { 'keys.txt': false } } },
        ryujinxFirmware: false,
    });
    assert.deepEqual(checksOf(rows, 'ryujinx').slice(1), [
        { id: 'keys', state: 'todo', params: { files: 'title.keys' } }, { id: 'firmware', state: 'todo' },
    ]);
    assert.deepEqual(checksOf(rows, 'cemu').slice(1), [{ id: 'keys', state: 'info', params: { files: 'keys.txt' } }]);
});

test('RetroArch — its BIOS systems and the cores of the systems with games', () => {
    const rows = buildEmuSetupStatus({
        ...base,
        launchers: [{ id: 'retroarch', name: 'RetroArch' }],
        bios: { retroarch: { systems: { psx: 2, gba: 1 }, keys: {} } },
        retroSystems: [{ folder: 'snes', files: 4, core: true }, { folder: 'gba', files: 1, core: false }, { folder: 'nes', files: 0, core: false }],
    });
    assert.deepEqual(checksOf(rows, 'retroarch'), [
        { id: 'retroBios', state: 'ok', params: { systems: 'PS1, GBA' } },
        { id: 'cores', state: 'todo', params: { folders: 'gba' } },
    ]);
});
