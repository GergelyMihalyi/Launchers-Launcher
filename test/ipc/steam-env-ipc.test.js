'use strict';

// lib/ipc/steam-env-ipc.js — the Steam env wrapper: a game's status, the clipboard copy, the env files' sync.

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerSteamEnvIpc } = require('../../lib/ipc/steam-env-ipc.js');
const { fakeIpcMain, fakeLog } = require('../helpers/ipc.js');

const W = '/h/.local/share/launchers-launcher/steam-env.sh';

function setup(over = {}) {
    const ipcMain = fakeIpcMain();
    const log = fakeLog();
    const written = {};
    const state = { installs: 0, clip: null, files: over.files || [] };
    const launchOptions = over.launchOptions || { 10: `X=1 ${W} %command%`, 20: 'mangohud %command%' };
    const envFiles = {
        wrapperPath: () => W,
        installWrapper: () => { state.installs++; return 'current'; },
        writeGameEnv: (appid, env) => {
            const had = appid in written;
            if (!Object.keys(env).length) { delete written[appid]; return had ? 'removed' : 'unchanged'; }
            written[appid] = env;
            return 'written';
        },
        listGameEnvFiles: () => state.files,
    };
    const h = registerSteamEnvIpc({
        ipcMain, log, repoRoot: '/repo',
        writeClipboard: async (t) => { if (over.clipRefuses) return { ok: false, via: 'electron' }; state.clip = t; return { ok: true, via: 'wl-copy' }; },
        defaultSteamRoot: () => '/s',
        findInstalledSteamGames: () => [{ appid: '10' }, { appid: '20' }, { appid: 'x' }],
        envProviders: () => over.envProviders || [
            (key) => (key === 'steam-game-10' ? { MANGOHUD: '1' } : {}),
            (key) => (key === 'steam-game-10' ? { PROTON_ENABLE_WAYLAND: '1' } : {}),
        ],
        fpsCapEnv: async (key) => (key === 'steam-game-10' ? { DXVK_FRAME_RATE: '60' } : {}),
        envFiles,
        readConfig: () => ({ launchOptions, localConfigFound: true }),
        isFlatpakSteam: () => !!over.flatpak,
    });
    return { ipcMain, h, log, written, state };
}

test('the channels', () => {
    assert.deepEqual(setup().ipcMain.channels().sort(), ['copy-steam-launch-option', 'get-steam-env-game', 'get-steam-env-games']);
});

test('get-steam-env-game — wrapped or not, the current option; not a Steam key; the flatpak Steam', async () => {
    const { ipcMain } = setup();
    assert.deepEqual(await ipcMain.invoke('get-steam-env-game', 'steam-game-10'),
        { ok: true, available: true, supported: true, wrapped: true, seen: true, option: `X=1 ${W} %command%` });
    assert.equal((await ipcMain.invoke('get-steam-env-game', 'steam-game-20')).wrapped, false);
    assert.deepEqual(await ipcMain.invoke('get-steam-env-game', 'heroic-game-x'), { ok: true, available: false });
    assert.equal((await setup({ flatpak: true }).ipcMain.invoke('get-steam-env-game', 'steam-game-10')).supported, false);
});

test('copy-steam-launch-option — the user\'s text + the wrapper on the clipboard; the wrapper installed first', async () => {
    const { ipcMain, state } = setup();
    const res = await ipcMain.invoke('copy-steam-launch-option', 'steam-game-20');
    assert.deepEqual(res, { ok: true, text: `mangohud ${W} %command%`, wrapped: false, copied: true });
    assert.equal(state.clip, `mangohud ${W} %command%`);
    assert.equal(state.installs, 1);
    assert.equal((await ipcMain.invoke('copy-steam-launch-option', 'steam-game-10')).wrapped, true);
    assert.equal((await ipcMain.invoke('copy-steam-launch-option', 'lutris-game-1')).ok, false);
    assert.equal((await setup({ flatpak: true }).ipcMain.invoke('copy-steam-launch-option', 'steam-game-10')).ok, false);
});

test('copy-steam-launch-option — a clipboard that does not read back: still the text (shown for typing), `copied: false`, a WARN', async () => {
    const { ipcMain, log, state } = setup({ clipRefuses: true });
    const res = await ipcMain.invoke('copy-steam-launch-option', 'steam-game-20');
    assert.deepEqual(res, { ok: true, text: `mangohud ${W} %command%`, wrapped: false, copied: false });
    assert.equal(state.clip, null);
    assert.ok(log.lines.some((l) => /WARN.*clipboard did not take/.test(l)), log.lines.join('\n'));
});

test('get-steam-env-games — the appids whose launch option runs the wrapper', async () => {
    assert.deepEqual(await setup().ipcMain.invoke('get-steam-env-games'), { ok: true, games: ['10'] });
    assert.deepEqual(await setup({ flatpak: true }).ipcMain.invoke('get-steam-env-games'), { ok: true, games: [] });
});

test('prepareGame — every feature\'s env + the FPS cap; a game without the wrapper gets a warning in the log', async () => {
    const { h, written, log } = setup({ launchOptions: { 10: 'mangohud %command%' } });
    await h.prepareGame('10');
    assert.deepEqual(written['10'], { MANGOHUD: '1', PROTON_ENABLE_WAYLAND: '1', DXVK_FRAME_RATE: '60' });
    assert.match(log.lines.join('\n'), /WARN .*lacks the wrapper/);
});

test('resync — every installed game (+ a leftover file), quietly; a request during a run runs once more', async () => {
    const { h, written, state, log } = setup({ files: ['99'] });
    written['99'] = { OLD: '1' };
    await Promise.all([h.resync(), h.resync(), h.resync()]);
    assert.deepEqual(Object.keys(written), ['10']); // 20: nothing on, 99: uninstalled → removed, x: junk appid skipped
    assert.equal(state.installs, 2); // the first run + exactly one more for the requests made meanwhile
    assert.match(log.lines.join('\n'), /env file\(s\) updated/);
    assert.equal(await setup({ flatpak: true }).h.resync(), undefined);
});

test('the env providers are asked with `hostPreload` (the wrapper appends `NAME+` keys, e.g. MangoHud\'s OpenGL shim)', async () => {
    const seen = [];
    const { h, written } = setup({ envProviders: [(key, opts) => { seen.push(opts); return { 'LD_PRELOAD+': '/usr/$LIB/x.so' }; }] });
    await h.prepareGame('20');
    assert.deepEqual(seen, [{ quiet: false, hostPreload: true }]);
    assert.deepEqual(written['20'], { 'LD_PRELOAD+': '/usr/$LIB/x.so' });
});

test('a Zink game with frame generation → the FPS cap also through MangoHud\'s fps_limit (the Vulkan layer under lsfg-vk)', async () => {
    const { h, written, log } = setup({ envProviders: [(key) => (key === 'steam-game-10' ? { MESA_LOADER_DRIVER_OVERRIDE: 'zink', LSFGVK_MULTIPLIER: '2' } : {})] });
    await h.prepareGame('10');
    assert.deepEqual(written['10'], {
        MESA_LOADER_DRIVER_OVERRIDE: 'zink', LSFGVK_MULTIPLIER: '2', DXVK_FRAME_RATE: '60', MANGOHUD: '1', MANGOHUD_CONFIG: 'no_display,fps_limit=120',
    });
    assert.match(log.lines.join('\n'), /fps_limit=120/);
});

test('a Zink game whose launch option runs MangoHud itself → read_cfg: the user\'s own overlay stays shown', async () => {
    const { h, written } = setup({
        launchOptions: { 10: `mangohud ${W} %command%` },
        envProviders: [(key) => (key === 'steam-game-10' ? { MESA_LOADER_DRIVER_OVERRIDE: 'zink', LSFGVK_MULTIPLIER: '2' } : {})],
    });
    await h.prepareGame('10');
    assert.equal(written['10'].MANGOHUD_CONFIG, 'read_cfg,fps_limit=120');
});
