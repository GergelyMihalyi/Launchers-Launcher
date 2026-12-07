'use strict';

// renderer/settings/settings-emu-setup.js — the launchers it serves (= main's list) and the wording of every checklist line main can build.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { emuCheckKey, EMU_CHECK_TEXT, EMU_SETUP_LAUNCHER_IDS } = requireRenderer('settings/settings-emu-setup.js');
const { ROOT_EMULATOR_IDS } = require('../../lib/emu-setup/emu-systems.js');
const { buildEmuSetupStatus } = require('../../lib/emu-setup/emu-setup-status.js');
const { I18N } = requireRenderer('i18n/i18n.js');

test('EMU_SETUP_LAUNCHER_IDS — the same launchers main serves (ROOT_EMULATOR_IDS + RetroArch)', () => {
    assert.deepEqual([...EMU_SETUP_LAUNCHER_IDS].sort(), [...ROOT_EMULATOR_IDS, 'retroarch'].sort());
});

test('emuCheckKey — every check state main builds has a line, in both languages', () => {
    const launchers = [...EMU_SETUP_LAUNCHER_IDS].map((id) => ({ id, name: id }));
    const variants = [
        { romRoot: '', folderCounts: {}, ryujinxFirmware: false, seeds: { duckstation: 'pending', pcsx2: 'own' } },
        { romRoot: '/g', folderCounts: { psx: 1, ps2: 1, snes: 2 }, ryujinxFirmware: true, seeds: { duckstation: 'seeded', pcsx2: 'seeded' } },
    ];
    const bios = (n, has) => ({ systems: n ? { psx: n, ps2: n, gba: n } : {}, keys: { 'prod.keys': has, 'title.keys': has, 'keys.txt': has } });
    const seen = new Set();
    for (const [i, v] of variants.entries()) {
        const rows = buildEmuSetupStatus({
            launchers, ...v,
            unseen: [{ source: 'duckstation', dir: '/g/psx', visible: false }],
            bios: Object.fromEntries(launchers.map((l) => [l.id, bios(i, i === 1)])),
            retroSystems: [{ folder: 'snes', files: 2, core: i === 1 }],
        });
        for (const c of rows.flatMap((r) => r.checks)) {
            const key = emuCheckKey(c);
            assert.ok(key, `no line for ${c.id}:${c.state}`);
            assert.ok(I18N.hu[key] && I18N.en[key], `${key} missing from a table`);
            seen.add(key);
        }
    }
    const all = Object.values(EMU_CHECK_TEXT).flatMap((t) => Object.values(t));
    assert.deepEqual(all.filter((k) => !seen.has(k)), [], 'a wording no check state reaches');
});

test('emuCheckKey — an unknown check → null', () => {
    assert.equal(emuCheckKey({ id: 'nope', state: 'ok' }), null);
    assert.equal(emuCheckKey({ id: 'seed', state: 'ok', params: { by: 'nobody' } }), null);
    assert.equal(emuCheckKey(null), null);
});
