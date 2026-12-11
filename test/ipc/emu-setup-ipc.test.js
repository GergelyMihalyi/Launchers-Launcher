'use strict';

// lib/ipc/emu-setup-ipc.js — the emulator setup's handlers with fake deps over temp folders: the game folder (validation, creation,
// permissions, BIOS, RetroArch scan), the BIOS folder, the checklist, the starting config before a launch.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const { fakeIpcMain } = require('../helpers/ipc.js');
const { buildFakePs2Bios } = require('../helpers/fixtures.js');
const { createEmuSetupHandlers, registerEmuSetupIpc } = require('../../lib/ipc/emu-setup-ipc.js');
const { scanBiosFolder } = require('../../lib/emu-setup/bios-folder-scan.js');

function setup({ launchers = ['pcsx2', 'duckstation', 'retroarch'] } = {}) {
    const base = tmpDir();
    const r = (n) => path.join(base, n);
    const data = {};
    const config = { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; } };
    const calls = { grants: [], invalidated: [], sent: [], exec: [], access: [] }; // `access`: the ROM-access check's items
    const lib = (fns) => ({ library: fns });
    const deps = {
        config,
        log: () => {},
        sendToRenderer: (ch, payload) => calls.sent.push({ ch, payload }),
        getLaunchers: () => launchers.map((id) => ({ id, name: id, cmd: 'flatpak', args: ['run', `x.${id}`] })),
        emulatorSources: {
            duckstation: lib({ duckstationConfigRoot: () => r('duck') }),
            pcsx2: lib({ pcsx2ConfigRoot: () => r('pcsx2') }),
            ryujinx: lib({ ryujinxConfigRoot: () => r('ryu') }),
            cemu: lib({ cemuDataRoot: () => r('cemu') }),
        },
        retroarchConfigRoot: () => r('ra'),
        invalidateGameSource: (id) => calls.invalidated.push(id),
        romAccessCheck: async () => ({ ok: true, items: calls.access }),
        grantDir: async (appId, dir) => { calls.grants.push({ appId, dir }); return { ok: true }; },
        exec: async (cmd, args) => { calls.exec.push(args.join(' ')); return { stdout: '' }; },
        scan: async (source, args) => scanBiosFolder(args[0]), // the scan child's BIOS walk, in-process here
    };
    return { base, r, data, calls, deps, h: createEmuSetupHandlers(deps) };
}

test('setRomRoot — an unusable folder is refused, nothing saved', async () => {
    const { h, data } = setup();
    for (const bad of ['relative/ROMs', '/usr/share/roms', 42, null]) {
        assert.deepEqual(await h.setRomRoot(bad), { ok: false, reason: 'invalid folder' });
    }
    assert.equal(data.romRoot, undefined);
});

test('setRomRoot — creates the layout, saves, grants the unseen folders, copies the BIOS, starts RetroArch on its systems', async () => {
    const env = setup();
    const root = path.join(env.base, 'ROMs');
    writeFile(root, 'bios/scph39001.bin', buildFakePs2Bios('0160EC20011004'));
    writeFile(root, 'snes/game.sfc', 'x');
    const { h, data, calls, r } = env;
    calls.access = [{ appId: 'x.pcsx2', dir: path.join(root, 'ps2'), visible: false }];
    const res = await h.setRomRoot(root);
    assert.equal(res.ok, true);
    assert.ok(res.created > 10);
    assert.equal(data.romRoot, root);
    assert.deepEqual(calls.grants, [{ appId: 'x.pcsx2', dir: fs.realpathSync(root) }]);
    assert.equal(res.biosCopied, 2, 'PCSX2 + RetroArch');
    assert.ok(fs.existsSync(r('pcsx2/bios/scph39001.bin')));
    assert.equal(res.scanning, true);
    assert.ok(calls.invalidated.includes('pcsx2') && calls.invalidated.includes('retroAll'));
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(calls.exec.some((a) => a.endsWith(`--scan=${path.join(root, 'snes')}`)));
    assert.ok(calls.sent.some((s) => s.ch === 'emu-setup-changed' && s.payload.retroarchScan.ok));
});

test('refreshEmuSetup — without a game folder nothing happens; with one it is applied again', async () => {
    const { h, base } = setup();
    assert.deepEqual(await h.refreshEmuSetup(), { ok: false, reason: 'no game folder' });
    await h.setRomRoot(path.join(base, 'ROMs'));
    const again = await h.refreshEmuSetup();
    assert.equal(again.ok, true);
    assert.equal(again.created, 0);
});

test('setBiosDir — an existing absolute folder, or back to the default with null / ""', async () => {
    const { h, base, data } = setup();
    await h.setRomRoot(path.join(base, 'ROMs'));
    assert.deepEqual(await h.setBiosDir('/no/such/folder'), { ok: false, reason: 'invalid folder' });
    const mine = path.join(base, 'mybios');
    fs.mkdirSync(mine);
    assert.deepEqual(await h.setBiosDir(mine), { ok: true, biosDir: mine });
    assert.deepEqual(await h.setBiosDir(null), { ok: true, biosDir: path.join(base, 'ROMs', 'bios') });
    assert.equal(data.biosDir, '');
});

test('getEmuSetup — the folders, the suggestion, the served launchers and the checklist rows', async () => {
    const { h, base } = setup({ launchers: ['pcsx2', 'steam'] });
    const before = await h.getEmuSetup();
    assert.equal(before.ok, true);
    assert.equal(before.romRoot, '');
    assert.ok(before.suggested && before.suggested.path);
    assert.ok(before.emulatorIds.includes('retroarch') && before.emulatorIds.includes('pcsx2'));
    assert.deepEqual(before.emulators.map((e) => e.id), ['pcsx2']);
    assert.deepEqual(before.emulators[0].checks[0], { id: 'folder', state: 'todo' });
    await h.setRomRoot(path.join(base, 'ROMs'));
    const after = await h.getEmuSetup();
    assert.equal(after.emulators[0].checks[0].state, 'info', 'an empty ps2 folder');
});

test('prepareEmulator — null when there is nothing to write (no seed / own config), a Promise that writes it otherwise', async () => {
    const { h, r } = setup();
    assert.equal(h.prepareEmulator('steam'), null);
    writeFile(r('duck'), 'settings.ini', '[Main]\n');
    assert.equal(h.prepareEmulator('duckstation'), null);
    const pending = h.prepareEmulator('pcsx2');
    assert.ok(pending && typeof pending.then === 'function');
    await pending;
    assert.ok(fs.existsSync(r('pcsx2/inis/PCSX2.ini')));
    assert.equal(h.prepareEmulator('pcsx2'), null);
});

test('registerEmuSetupIpc — its channels', () => {
    const ipcMain = fakeIpcMain();
    registerEmuSetupIpc({ ...setup().deps, ipcMain });
    assert.deepEqual(ipcMain.channels(), ['get-emu-setup', 'import-bios', 'refresh-emu-setup', 'scan-retroarch', 'set-bios-dir', 'set-rom-root']);
});
