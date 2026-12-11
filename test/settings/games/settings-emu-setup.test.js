'use strict';

// renderer/settings/games/settings-emu-setup.js — the launchers it serves (= main's list) and the wording of every checklist line main can build.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../../helpers/renderer-env.js');
const { emuCheckKey, EMU_CHECK_TEXT, EMU_SETUP_LAUNCHER_IDS } = requireRenderer('settings/games/settings-emu-setup.js');
const { ROOT_EMULATOR_IDS } = require('../../../lib/emu-setup/emu-systems.js');
const { buildEmuSetupStatus } = require('../../../lib/emu-setup/emu-setup-status.js');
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

// The folder browser's listing out (the game folder on a sleeping NAS) — the view stays the emulator setup's: a re-entered view gets its
// own data, the stale listing never pops up over it, and data arriving while browsing is drawn once the browser closes.
test('emulator setup — a game folder listing out, ○, re-entry: the late listing stays dropped and the fresh data renders', async () => {
    const { stubLauncher } = require('../../helpers/renderer-env.js');
    const settings = requireRenderer('settings/settings.js');
    const { BTN } = requireRenderer('controller/controller-edge.js');
    const pad = (...keys) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: keys.includes(i), value: 0 })), axes: [0, 0, 0, 0] });
    const flush = () => new Promise((r) => setImmediate(r));
    const content = () => String(globalThis.document.getElementById('settingsContent').innerHTML);
    const setups = [];
    const browses = [];
    globalThis.launcher = stubLauncher({
        getEmuSetup: () => new Promise((res) => setups.push(res)),
        browseDir: () => new Promise((res) => browses.push(res)),
    });
    const data = (romRoot) => ({ ok: true, romRoot, emulators: [], bios: {}, biosDir: '' });
    const view = settings.SETTINGS_VIEWS['emu-setup'];
    settings.setSettingsView('emu-setup');
    view.open();
    setups.shift()(data('/mnt/nas/ROMs'));
    await flush();
    view.handle(pad());
    view.handle(pad(BTN.cross)); // ✕ on "Game folder" → the listing goes out
    assert.equal(browses.length, 1);
    view.handle(pad());
    view.handle(pad(BTN.circle)); // ○ cancels the browser, not the view
    assert.equal(settings.settingsView, 'emu-setup');
    assert.match(content(), /ROMs/);
    view.open(); // re-entered
    browses.shift()({ ok: true, path: '/mnt/nas/ROMs', parent: '/mnt/nas', dirs: [] });
    await flush();
    setups.shift()(data('/home/u/Games'));
    await flush();
    assert.match(content(), /home\/u\/Games/);
    view.handle(pad());
    view.handle(pad(BTN.cross)); // browsing again — this listing answers
    browses.shift()({ ok: true, path: '/home/u/Games', parent: '/home/u', dirs: [] });
    await flush();
    requireRenderer('settings/games/settings-emu-setup.js').onEmuSetupChanged({}); // a scan push while browsing
    setups.shift()(data('/srv/roms'));
    await flush();
    view.handle(pad());
    view.handle(pad(BTN.circle));
    assert.match(content(), /srv\/roms/);
    settings.setSettingsView(null);
});
