'use strict';

// lib/ipc/proton-ipc.js — a Heroic / Steam game's switch state, the per-game choice, the launch env.

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerProtonIpc } = require('../../lib/ipc/proton-ipc.js');
const { fakeIpcMain, fakeLog } = require('../helpers/ipc.js');

function fakeConfig(init = {}) {
    const data = { ...init };
    return { get: (k, fb) => (k in data ? JSON.parse(JSON.stringify(data[k])) : fb), set: (k, v) => { data[k] = v; }, data };
}

const HEROIC = {
    ge: { runner: { type: 'proton', name: 'GE-Proton10-34' }, env: { PROTON_ENABLE_WAYLAND: '1' } },
    valve: { runner: { type: 'proton', name: 'Proton - Proton 11.0' }, env: {} },
    wine: { runner: { type: 'wine', name: 'Default Wine - Not Found' }, env: {} },
};

// Steam (lib/proton/steam-proton-config.js `readSteamProtonConfig`): 10 = GE + wrapper + its own HDR in the launch option; 20 = GE without
// the wrapper; 30 = a GE version that is not installed; 40 = Steam's default Proton; 50 = a native game (no Proton).
const STEAM = {
    10: { runner: { type: 'proton', name: 'GE-Proton11-11-x86_64', installed: true }, env: { PROTON_ENABLE_HDR: '1' }, wrapped: true },
    20: { runner: { type: 'proton', name: 'GE-Proton11-11-x86_64', installed: true }, env: {}, wrapped: false },
    30: { runner: { type: 'proton', name: 'GE-Proton10-34', installed: false }, env: {}, wrapped: true },
    40: { runner: { type: 'proton', name: '', installed: true }, env: {}, wrapped: true },
    50: { runner: null, env: {}, wrapped: true },
};

function setup(init) {
    const ipcMain = fakeIpcMain();
    const reads = [];
    const config = fakeConfig(init);
    const log = fakeLog();
    let changed = 0;
    const h = registerProtonIpc({
        ipcMain, config, log,
        listAppNames: () => ['ge', 'valve', 'wine', 'boom'],
        findLogo: () => '/s/appcache/librarycache/1493710/header.jpg',
        readHeroicConfig: (appName) => { reads.push(appName); if (appName === 'boom') throw new Error('x'); return HEROIC[appName] || { runner: null, env: {} }; },
        readSteamConfig: (appid) => STEAM[appid] || { runner: null, env: {}, wrapped: false },
        listSteamAppIds: () => ['10', '30', '40', '50'],
        onEnvChanged: () => { changed++; },
        valueOptions: async () => ({ waylandMonitor: [{ value: 'DP-3', label: 'DP-3 — 2560×1080' }], fsr4Version: [{ value: '4.0.0', label: '4.0.0' }] }),
    });
    return { ipcMain, h, reads, config, log, changes: () => changed };
}

test('the channels', () => {
    assert.deepEqual(setup().ipcMain.channels().sort(), ['get-proton-game', 'get-proton-games', 'set-proton-game', 'set-proton-game-value']);
});

test('get-proton-game — available only for a Heroic game with a Proton runner; GE or not is reported', async () => {
    const { ipcMain, reads } = setup({ protonDefaults: { fsr4: true } });
    const ge = await ipcMain.invoke('get-proton-game', 'heroic-game-ge');
    assert.deepEqual([ge.ok, ge.available, ge.runner, ge.readsSwitches], [true, true, 'GE-Proton10-34', true]);
    const sw = Object.fromEntries(ge.switches.map((s) => [s.id, s]));
    assert.deepEqual([sw.fsr4.mode, sw.fsr4.on, sw.wayland.heroic], ['default', true, '1']);
    assert.equal((await ipcMain.invoke('get-proton-game', 'heroic-game-valve')).readsSwitches, false);
    assert.equal((await ipcMain.invoke('get-proton-game', 'heroic-game-wine')).available, false);
    const lutris = await ipcMain.invoke('get-proton-game', 'lutris-game-1');
    assert.deepEqual([lutris.ok, lutris.available], [true, false]);
    assert.equal((await ipcMain.invoke('get-proton-game', 'steam-game-50')).available, false); // a native Steam game
    assert.deepEqual(reads, ['ge', 'valve', 'wine']); // a non-Heroic key never reads Heroic's config
    assert.equal((await ipcMain.invoke('get-proton-game', 'heroic-game-boom')).available, false); // a read error: no row
});

test('set-proton-game — saves one switch and answers with the fresh state; junk rejected', async () => {
    const { ipcMain, config } = setup();
    const res = await ipcMain.invoke('set-proton-game', { key: 'heroic-game-ge', id: 'hdr', mode: 'on' });
    assert.equal(res.available, true);
    assert.equal(res.switches.find((s) => s.id === 'hdr').mode, 'on');
    assert.deepEqual(config.data.protonGames, { 'heroic-game-ge': { hdr: true } });
    for (const p of [{ key: 'lutris-game-1', id: 'hdr', mode: 'on' }, { key: 'heroic-game-ge', id: 'x', mode: 'on' }, null]) {
        assert.equal((await ipcMain.invoke('set-proton-game', p)).ok, false);
    }
});

test('set-proton-game — a saved change asks for the Steam env resync (onEnvChanged); a rejected one does not', async () => {
    const { ipcMain, config, changes } = setup();
    await ipcMain.invoke('set-proton-game', { key: 'steam-game-10', id: 'fsr4', mode: 'on' });
    assert.deepEqual(config.data.protonGames, { 'steam-game-10': { fsr4: true } });
    await ipcMain.invoke('set-proton-game', { key: 'steam-game-10', id: 'nope', mode: 'on' });
    assert.equal(changes(), 1);
});

test('get-proton-game — a Steam game: its tool, the launch option\'s own env, the wrapper, a missing GE version', async () => {
    const { ipcMain } = setup({ protonDefaults: { hdr: true } });
    const ge = await ipcMain.invoke('get-proton-game', 'steam-game-10');
    assert.deepEqual([ge.available, ge.client, ge.runner, ge.readsSwitches, ge.wrapped, ge.runnerMissing],
        [true, 'steam', 'GE-Proton11-11-x86_64', true, true, false]);
    assert.equal(ge.switches.find((s) => s.id === 'hdr').heroic, '1'); // the launch option's own value is reported
    assert.equal((await ipcMain.invoke('get-proton-game', 'steam-game-20')).wrapped, false);
    const missing = await ipcMain.invoke('get-proton-game', 'steam-game-30');
    assert.deepEqual([missing.runnerMissing, missing.readsSwitches], [true, false]);
    const def = await ipcMain.invoke('get-proton-game', 'steam-game-40');
    assert.deepEqual([def.available, def.runner, def.readsSwitches], [true, '', false]);
});

test('launchEnv — a Steam game: ours, not the ones its launch option sets; `quiet` writes no log line', () => {
    const { h, log } = setup({ protonDefaults: { hdr: true, wayland: true } });
    assert.deepEqual(h.launchEnv('steam-game-10', { quiet: true }), { PROTON_ENABLE_WAYLAND: '1' });
    assert.equal(log.lines.length, 0);
    h.launchEnv('steam-game-10');
    assert.equal(log.lines.length, 1);
});

test('launchEnv — the switches on (not the ones Heroic sets), nothing for a Wine runner or another source', () => {
    const { h } = setup({ protonDefaults: { fsr4: true, wayland: true, hdr: true }, protonGames: { 'heroic-game-ge': { pipewire: true } } });
    assert.deepEqual(h.launchEnv('heroic-game-ge'), { PROTON_ENABLE_HDR: '1', PROTON_FSR4_UPGRADE: '1', PROTON_ENABLE_PIPEWIRE: '1' });
    assert.deepEqual(h.launchEnv('heroic-game-valve'), { PROTON_ENABLE_WAYLAND: '1', PROTON_ENABLE_HDR: '1', PROTON_FSR4_UPGRADE: '1' });
    assert.deepEqual(h.launchEnv('heroic-game-wine'), {});
    assert.deepEqual(h.launchEnv('retroarch-rom:/x.sfc'), {});
    assert.deepEqual(setup().h.launchEnv('heroic-game-ge'), {}); // all off by default → a running Heroic is not closed
});

test('get-proton-games — the Heroic games with a switch active (ours or Heroic\'s own), Proton runner only; the logo as a file:// URL', async () => {
    const { ipcMain } = setup({ protonGames: { 'heroic-game-valve': { fsr4: true }, 'heroic-game-wine': { fsr4: true } } });
    const res = await ipcMain.invoke('get-proton-games');
    // ge: Heroic's own Wayland is active; valve: our fsr4; wine: not Proton; boom: read error; steam-game-10: its launch option's HDR —
    // but HDR needs Wayland, which is off; the other Steam ones have nothing on
    assert.deepEqual(res, { ok: true, games: ['heroic-game-ge', 'heroic-game-valve'], badge: 'file:///s/appcache/librarycache/1493710/header.jpg' });
});

test('get-proton-games — a Steam game only with the wrapper in its launch option', async () => {
    const { ipcMain } = setup({ protonDefaults: { fsr4: true } });
    const res = await ipcMain.invoke('get-proton-games');
    // 20 (no wrapper) is not listed by listSteamAppIds; 50 is native → only 10, 30, 40 among the Steam games
    assert.deepEqual(res.games.filter((k) => k.startsWith('steam-')), ['steam-game-10', 'steam-game-30', 'steam-game-40']);
});

test('get-proton-game — the value rows with their choices; none for a game without a Proton runner', async () => {
    const { ipcMain } = setup({ protonGameValues: { 'heroic-game-ge': { waylandMonitor: 'DP-3' } } });
    const ge = await ipcMain.invoke('get-proton-game', 'heroic-game-ge');
    const v = Object.fromEntries(ge.values.map((x) => [x.id, x]));
    // Heroic's own Wayland meets the requirement
    assert.deepEqual([v.waylandMonitor.value, v.waylandMonitor.active, v.waylandMonitor.options.length], ['DP-3', true, 1]);
    assert.deepEqual([v.fsr4Version.value, v.fsr4Version.blocked, v.fsr4Version.options[0].value], ['', true, '4.0.0']);
    assert.deepEqual((await ipcMain.invoke('get-proton-game', 'heroic-game-wine')).values, []);
});

test('get-proton-game — a failed choices lookup leaves the rows without choices (logged), not a rejected invoke', async () => {
    const ipcMain = fakeIpcMain();
    const log = fakeLog();
    registerProtonIpc({
        ipcMain, config: fakeConfig(), log, readHeroicConfig: () => HEROIC.ge, listAppNames: () => [], listSteamAppIds: () => [],
        findLogo: () => null, readSteamConfig: () => ({ runner: null, env: {} }), valueOptions: async () => { throw new Error('boom'); },
    });
    const res = await ipcMain.invoke('get-proton-game', 'heroic-game-ge');
    assert.ok(res.available && res.values.length && res.values.every((v) => v.options.length === 0));
    assert.ok(log.lines.some((l) => /value choices/.test(l)));
});

test('set-proton-game-value — saves one value (`\'\'` = automatic), answers with the fresh state, asks for the resync; junk rejected', async () => {
    const { ipcMain, config, changes } = setup();
    const res = await ipcMain.invoke('set-proton-game-value', { key: 'steam-game-10', id: 'fsr4Version', value: '4.0.0' });
    assert.equal(res.values.find((v) => v.id === 'fsr4Version').value, '4.0.0');
    assert.deepEqual(config.data.protonGameValues, { 'steam-game-10': { fsr4Version: '4.0.0' } });
    for (const p of [{ key: 'lutris-game-1', id: 'fsr4Version', value: '4.0.0' }, { key: 'steam-game-10', id: 'fsr4Version', value: '1' },
        { key: 'steam-game-10', id: 'hdr', value: '4.0.0' }, null]) {
        assert.equal((await ipcMain.invoke('set-proton-game-value', p)).ok, false);
    }
    await ipcMain.invoke('set-proton-game-value', { key: 'steam-game-10', id: 'fsr4Version', value: '' });
    assert.deepEqual(config.data.protonGameValues, {});
    assert.equal(changes(), 2);
});

test('launchEnv — the values: the FSR4 version replaces `1`, the monitor follows Heroic\'s own Wayland', () => {
    const { h } = setup({
        protonDefaults: { fsr4: true },
        protonGameValues: { 'heroic-game-ge': { fsr4Version: '4.0.0', waylandMonitor: 'HDMI-A-1' }, 'heroic-game-valve': { waylandMonitor: 'DP-3' } },
    });
    assert.deepEqual(h.launchEnv('heroic-game-ge'), { PROTON_FSR4_UPGRADE: '4.0.0', PROTON_WAYLAND_MONITOR: 'HDMI-A-1' });
    assert.deepEqual(h.launchEnv('heroic-game-valve'), { PROTON_FSR4_UPGRADE: '1' }); // no Wayland → no monitor
});
