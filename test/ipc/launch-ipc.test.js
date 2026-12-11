'use strict';

// lib/ipc/launch-ipc.js — body of the `launch-*` IPC handlers (launcher + game launch). The `deps` are
// fully injectable (no Electron / path / os), so the payload validation + the
// switchToRunning branch are unit-testable (the pure cmd/args builders: test/launch/launch-specs.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLaunchHandlers } = require('../../lib/ipc/launch-ipc.js');
const { createEmulatorSources } = require('../../lib/launchers/emulator-sources/emulator-sources.js');

// The real descriptor (with the real library modules) — the `launch` fields do not touch ctx.
const emulatorSources = createEmulatorSources({ config: { get: (k, d) => d }, workerScans: {}, activeRpcs3ConfigRoot: () => '/x' });

// --- Factory: handler branches ---

function makeHandlers(over = {}) {
    const calls = { spawn: [], switch: [], sent: [], log: [] };
    const deps = {
        getLaunchers: over.getLaunchers || (() => [
            { id: 'steam', name: 'Steam', cmd: 'steam', args: ['-gamepadui'] },
            { id: 'heroic', name: 'Heroic', cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl'] },
        ]),
        spawnGame: ({ appId, cmd, args, meta, extra }) => calls.spawn.push({ appId, cmd, args, meta, ...(extra ? { extra } : {}) }),
        switchToRunning: (launcher, pid) => calls.switch.push({ id: launcher.id, pid }),
        isLauncherRunning: over.isLauncherRunning || (async () => ({ running: false, pid: null })),
        corePathForSystem: over.corePathForSystem || ((sys) => (sys === 'SNES' ? '/cores/snes9x.so' : null)),
        isSteamRunning: over.isSteamRunning || (() => false),
        log: (m) => calls.log.push(m),
        sendToRenderer: (ch, payload) => calls.sent.push({ ch, payload }),
        // By default every ROM file "exists" (the fixture paths are not on disk).
        fileStatus: over.fileStatus || (async () => 'ok'),
        getCustomGameSources: over.getCustomGameSources || (() => []),
        ...(over.launchEnvs ? { launchEnvs: over.launchEnvs } : {}),
        ...(over.fpsCapEnv ? { fpsCapEnv: over.fpsCapEnv } : {}),
        ...(over.closeLauncher ? { closeLauncher: over.closeLauncher } : {}),
        ...(over.prepareSteamGame ? { prepareSteamGame: over.prepareSteamGame } : {}),
        ...(over.processEnvHas ? { processEnvHas: over.processEnvHas } : {}),
        // hermetic: never the real /proc
        processEnvOf: over.processEnvOf || (() => null),
        emulatorSources,
    };
    return { h: createLaunchHandlers(deps), calls };
}

test('launchApp — unknown id (the renderer\'s list a step behind): app-error releases the loading screen, no spawn', async () => {
    const { h, calls } = makeHandlers();
    await h.launchApp('no-such');
    assert.equal(calls.spawn.length, 0);
    assert.equal(calls.switch.length, 0);
    assert.deepEqual(calls.sent, [{
        ch: 'app-error', payload: { appId: 'no-such', error: 'Unknown launcher id: no-such', errorKey: 'err.unknownLauncher' },
    }]);
});

test('launchApp — not running: spawnGame with the cmd/args of the launcher', async () => {
    const { h, calls } = makeHandlers();
    await h.launchApp('steam');
    assert.deepEqual(calls.spawn, [{ appId: 'steam', cmd: 'steam', args: ['-gamepadui'], meta: undefined }]);
    assert.equal(calls.switch.length, 0);
});

test('launchApp — already running: switchToRunning (no spawn)', async () => {
    const { h, calls } = makeHandlers({ isLauncherRunning: async () => ({ running: true, pid: 4242 }) });
    await h.launchApp('steam');
    assert.deepEqual(calls.switch, [{ id: 'steam', pid: 4242 }]);
    assert.equal(calls.spawn.length, 0);
});

test('launchApp — a failure of the running check does not throw, falls back to spawn', async () => {
    const { h, calls } = makeHandlers({ isLauncherRunning: async () => { throw new Error('pgrep failed'); } });
    await h.launchApp('steam');
    assert.equal(calls.spawn.length, 1);
    assert.match(calls.log.join(), /Running-check error/);
});

test('launchRetroarchGame — missing path: app-error (retroMissingPath), no spawn', async () => {
    const { h, calls } = makeHandlers();
    await h.launchRetroarchGame({ system: 'SNES' });
    assert.equal(calls.spawn.length, 0);
    assert.deepEqual(calls.sent, [{ ch: 'app-error', payload: { appId: 'retroarch-game', error: 'Missing system or ROM path', errorKey: 'err.retroMissingPath' } }]);
});

test('launchRetroarchGame — no installed core: app-error (retroNoCore)', async () => {
    const { h, calls } = makeHandlers();
    await h.launchRetroarchGame({ system: 'PSP', path: '/roms/x.iso' });
    assert.equal(calls.spawn.length, 0);
    assert.equal(calls.sent[0].payload.errorKey, 'err.retroNoCore');
});

test('launchRetroarchGame — OK: spawnGame flatpak + the resolved core path; the ROM goes with the shared usage entry', async () => {
    const { h, calls } = makeHandlers();
    await h.launchRetroarchGame({ system: 'SNES', path: '/roms/a.sfc' });
    assert.deepEqual(calls.spawn, [{
        appId: 'retroarch-game', cmd: 'flatpak',
        args: ['run', 'org.libretro.RetroArch', '-L', '/cores/snes9x.so', '/roms/a.sfc'], meta: undefined, extra: { romPath: '/roms/a.sfc' },
    }]);
});

test('launchSteamGame — missing appid: reject; OK: spawn + appid-based appId', async () => {
    const { h, calls } = makeHandlers();
    await h.launchSteamGame(null);
    assert.equal(calls.sent[0].payload.errorKey, 'err.steamMissingAppid');
    await h.launchSteamGame({ appid: '620' });
    assert.deepEqual(calls.spawn, [{
        appId: 'steam-game-620', cmd: 'steam',
        args: ['-gamepadui', '-tenfoot', 'steam://rungameid/620'], meta: undefined,
    }]);
});

test('launchSteamGame — the env file for the launch-option wrapper is written BEFORE the URL goes to Steam', async () => {
    const order = [];
    const { h, calls } = makeHandlers({ prepareSteamGame: async (appid) => { order.push(`prepare ${appid}`); } });
    const spawn = calls.spawn;
    spawn.push = (x) => { order.push(`spawn ${x.appId}`); return Array.prototype.push.call(spawn, x); };
    await h.launchSteamGame({ appid: '620' });
    assert.deepEqual(order, ['prepare 620', 'spawn steam-game-620']);
});

test('launchHeroicGame — missing runner: reject; OK: spawn with meta', async () => {
    const { h, calls } = makeHandlers();
    await h.launchHeroicGame({ appName: 'X' });
    assert.equal(calls.sent[0].payload.errorKey, 'err.heroicMissingArgs');
    await h.launchHeroicGame({ appName: 'X', runner: 'gog', name: 'Game X', cover: '/x.png' });
    assert.equal(calls.spawn[0].appId, 'heroic-game-X');
    assert.deepEqual(calls.spawn[0].meta, {
        launcherId: 'heroic', key: 'heroic-game-X', name: 'Game X', cover: '/x.png', kind: 'heroic',
        params: { appName: 'X', runner: 'gog' },
    });
});

test('launchHeroicGame — frame generation / MangoHud env + FPS cap: `--env=` before the app id, NO user launch options', async () => {
    const { h, calls } = makeHandlers({
        launchEnvs: [(key) => (key === 'heroic-game-X' ? { MANGOHUD: '1' } : {})],
        fpsCapEnv: async (key) => (key === 'heroic-game-X' ? { DXVK_FRAME_RATE: '60' } : {}),
    });
    await h.launchHeroicGame({ appName: 'X', runner: 'gog' });
    assert.deepEqual(calls.spawn[0].args, [
        'run', '--env=MANGOHUD=1', '--env=DXVK_FRAME_RATE=60', 'com.heroicgameslauncher.hgl', '--no-gui', 'heroic://launch?appName=X&runner=gog',
    ]);
    // another game: no env, plain launch
    await h.launchHeroicGame({ appName: 'Y', runner: 'gog' });
    assert.deepEqual(calls.spawn[1].args, ['run', 'com.heroicgameslauncher.hgl', '--no-gui', 'heroic://launch?appName=Y&runner=gog']);
});

test('launchHeroicGame — Heroic already running + env: asks first (no spawn); confirmed: closes Heroic, then launches', async () => {
    const closed = [];
    let running = true;
    const { h, calls } = makeHandlers({
        launchEnvs: [() => ({ MANGOHUD: '1' })],
        isLauncherRunning: async () => ({ running, pid: 77 }),
        closeLauncher: async (l) => { closed.push(l.id); running = false; return true; },
    });
    await h.launchHeroicGame({ appName: 'X', runner: 'gog' });
    assert.equal(calls.spawn.length, 0);
    assert.equal(calls.sent[0].ch, 'launcher-restart-needed');
    assert.deepEqual(calls.sent[0].payload, { appId: 'heroic-game-X', launcherId: 'heroic', name: 'Heroic', appName: 'X' });
    await h.launchHeroicGame({ appName: 'X', runner: 'gog', closeRunning: true });
    assert.deepEqual(closed, ['heroic']);
    assert.equal(calls.spawn.length, 1);
});

test('launchHeroicGame — Heroic running but NO env: launches through it as before; a failed close: app-error', async () => {
    const { h, calls } = makeHandlers({ isLauncherRunning: async () => ({ running: true, pid: 77 }) });
    await h.launchHeroicGame({ appName: 'X', runner: 'gog' });
    assert.equal(calls.spawn.length, 1);
    const failing = makeHandlers({
        launchEnvs: [() => ({ MANGOHUD: '1' })],
        isLauncherRunning: async () => ({ running: true, pid: 77 }),
        closeLauncher: async () => false,
    });
    await failing.h.launchHeroicGame({ appName: 'X', runner: 'gog', closeRunning: true });
    assert.equal(failing.calls.spawn.length, 0);
    assert.equal(failing.calls.sent[0].payload.errorKey, 'err.launcherCloseFailed');
});

test('RecompLauncher (`freshEnv`) — MangoHud env on the RecompLauncher process; running: asks, unless it already has the env', async () => {
    const RL = { id: 'recomplauncher', name: 'RecompLauncher', cmd: '/a/RecompLauncher.AppImage', args: ['--bigpicture'] };
    const MH = { MANGOHUD: '1', MANGOHUD_CONFIG: 'fps' };
    let running = false;
    let envMatches = false;
    const closed = [];
    const { h, calls } = makeHandlers({
        getLaunchers: () => [RL],
        launchEnvs: [(key) => (key === 'recomplauncher-game-totk' ? MH : {})],
        isLauncherRunning: async () => ({ running, pid: running ? 99 : null }),
        processEnvHas: (pid, env) => envMatches && pid === 99 && env.MANGOHUD === '1',
        closeLauncher: async (l) => { closed.push(l.id); running = false; return true; },
    });
    await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'totk' });
    assert.deepEqual(calls.spawn[0], {
        appId: 'recomplauncher-game-totk', cmd: '/a/RecompLauncher.AppImage', args: ['--bigpicture', '--play', 'totk'], meta: undefined,
        extra: { env: MH },
    });
    // a game without the overlay: plain launch, even with RecompLauncher running
    running = true;
    await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'heylisten' });
    assert.equal(calls.spawn[1].extra, undefined);
    // running WITHOUT the env: held + asked (no spawn) …
    await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'totk' });
    assert.equal(calls.spawn.length, 2);
    assert.deepEqual(calls.sent[0], {
        ch: 'launcher-restart-needed',
        payload: { appId: 'recomplauncher-game-totk', launcherId: 'recomplauncher', name: 'RecompLauncher', appName: 'totk' },
    });
    // … confirmed: closed, then launched
    await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'totk', closeRunning: true });
    assert.deepEqual(closed, ['recomplauncher']);
    assert.equal(calls.spawn.length, 3);
    // running and already started with the same env (an earlier launch of ours): no question, no restart
    running = true;
    envMatches = true;
    await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'totk' });
    assert.equal(calls.spawn.length, 4);
    assert.deepEqual(closed, ['recomplauncher']);
});

test('RecompLauncher — frame generation: the running instance hands EVERY game its env, so its frame-generation env must match exactly', async () => {
    const RL = { id: 'recomplauncher', name: 'RecompLauncher', cmd: '/a/RecompLauncher.AppImage', args: ['--bigpicture'] };
    const FG2 = { LSFGVK_ENV: '1', LSFGVK_MULTIPLIER: '2', LSFGVK_DLL_PATH: '/d/Lossless.dll' };
    const FG3 = { ...FG2, LSFGVK_MULTIPLIER: '3' };
    const wanted = { 'recomplauncher-game-totk': FG2, 'recomplauncher-game-zelda': FG3 };
    /** @type {Record<string, string>|null} */
    let instanceEnv = null; // the running RecompLauncher's /proc environ (null = not running)
    const closed = [];
    const { h, calls } = makeHandlers({
        getLaunchers: () => [RL],
        launchEnvs: [(key) => wanted[key] || {}],
        isLauncherRunning: async () => ({ running: !!instanceEnv, pid: instanceEnv ? 99 : null }),
        processEnvOf: (pid) => (pid === 99 ? instanceEnv : null),
        processEnvHas: (pid, env) => pid === 99 && !!instanceEnv && Object.entries(env).every(([k, v]) => instanceEnv[k] === v),
        closeLauncher: async (l) => { closed.push(l.id); instanceEnv = null; return true; },
    });
    // not running: frame generation on the new RecompLauncher process
    await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'totk' });
    assert.deepEqual(calls.spawn[0].extra, { env: FG2 });
    // it stayed open with 2× — the same game again: through it, no question
    instanceEnv = { HOME: '/h', ...FG2 };
    await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'totk' });
    assert.equal(calls.spawn.length, 2);
    // a game with frame generation OFF would get the instance's 2×: held + asked …
    await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'heylisten' });
    assert.equal(calls.spawn.length, 2);
    assert.deepEqual(calls.sent.at(-1), {
        ch: 'launcher-restart-needed',
        payload: { appId: 'recomplauncher-game-heylisten', launcherId: 'recomplauncher', name: 'RecompLauncher', appName: 'heylisten' },
    });
    assert.match(calls.log.at(-1), /with another frame generation setting/);
    // … confirmed: closed, then launched without the env
    await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'heylisten', closeRunning: true });
    assert.deepEqual(closed, ['recomplauncher']);
    assert.equal(calls.spawn.length, 3);
    assert.equal(calls.spawn[2].extra, undefined);
    // another multiplier (3× over a 2× instance): asked too — 2× is a subset check's blind spot
    instanceEnv = { ...FG2 };
    await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'zelda' });
    assert.equal(calls.spawn.length, 3);
    assert.equal(calls.sent.at(-1).ch, 'launcher-restart-needed');
    // an instance without frame generation (the user's own) + a game without it: handed over, no question
    instanceEnv = { HOME: '/h' };
    const asked = calls.sent.length;
    await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'heylisten' });
    assert.equal(calls.spawn.length, 4);
    assert.equal(calls.sent.length, asked);
    // its env unreadable (e.g. a flatpak's `flatpak ps` PID): no difference assumed — a game without env is handed over
    const unreadable = makeHandlers({
        getLaunchers: () => [RL],
        isLauncherRunning: async () => ({ running: true, pid: 99 }),
        processEnvOf: () => null,
    });
    await unreadable.h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'heylisten' });
    assert.equal(unreadable.calls.spawn.length, 1);
    assert.equal(unreadable.calls.sent.length, 0);
});

test('RecompLauncher — a game it will ask the setup of (`launch.envBlocked`) goes WITHOUT the env; a running instance must not carry frame generation', async () => {
    const RL = { id: 'recomplauncher', name: 'RecompLauncher', cmd: '/a/RecompLauncher.AppImage', args: ['--bigpicture'] };
    const FG2 = { LSFGVK_ENV: '1', LSFGVK_MULTIPLIER: '2', LSFGVK_DLL_PATH: '/d/Lossless.dll' };
    const asked = [];
    let instanceEnv = null;
    const { h, calls } = makeHandlers({
        getLaunchers: () => [RL],
        launchEnvs: [(key) => { asked.push(key); return FG2; }],
        isLauncherRunning: async () => ({ running: !!instanceEnv, pid: instanceEnv ? 99 : null }),
        processEnvOf: (pid) => (pid === 99 ? instanceEnv : null),
        closeLauncher: async () => { instanceEnv = null; return true; },
    });
    const real = emulatorSources.recomplauncher.launch;
    emulatorSources.recomplauncher.launch = { ...real, envBlocked: (id) => (id === 'totk' ? 'setup' : '') };
    try {
        await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'totk' });
        assert.equal(calls.spawn[0].extra, undefined, 'no env on the process its setup window lives in');
        assert.deepEqual(calls.spawn[0].args, ['--bigpicture', '--play', 'totk']);
        assert.deepEqual(asked, [], 'the env providers are not even asked (no "[frame-gen] … 2×" log line)');
        assert.match(calls.log.join('\n'), /without its per-game env .*reason: setup/);
        // a game it starts as usual still gets it
        await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'heylisten' });
        assert.deepEqual(calls.spawn[1].extra, { env: FG2 });
        // an instance already carrying frame generation would host the setup window with it: asked to restart
        instanceEnv = { ...FG2 };
        await h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'totk' });
        assert.equal(calls.spawn.length, 2);
        assert.equal(calls.sent.at(-1).ch, 'launcher-restart-needed');
    } finally {
        emulatorSources.recomplauncher.launch = real;
    }
});

test('RPCS3 (`idLaunch`, no `freshEnv`) — no generated env', async () => {
    const { h, calls } = makeHandlers({
        getLaunchers: () => [{ id: 'rpcs3', cmd: 'rpcs3', args: [] }],
        launchEnvs: [() => ({ MANGOHUD: '1' })],
    });
    await h.launchEmulatorGame({ source: 'rpcs3', titleId: 'BCES00510' });
    assert.deepEqual([calls.spawn[0].args, calls.spawn[0].extra], [['%RPCS3_GAMEID%:BCES00510'], undefined]);
});

test('launchLutrisGame — missing id: reject', async () => {
    const { h, calls } = makeHandlers();
    h.launchLutrisGame(null);
    assert.equal(calls.sent[0].payload.errorKey, 'err.lutrisMissingId');
    assert.equal(calls.spawn.length, 0);
});

test('launchLutrisGame — OK, no added Lutris launcher: native fallback', async () => {
    const { h, calls } = makeHandlers();
    h.launchLutrisGame({ id: 7 });
    assert.deepEqual(calls.spawn, [{ appId: 'lutris-game-7', cmd: 'lutris', args: ['lutris:rungameid/7'], meta: undefined }]);
});

test('launchLutrisGame — OK, flatpak Lutris launcher added', async () => {
    const { h, calls } = makeHandlers({
        getLaunchers: () => [{ id: 'lutris', name: 'Lutris', cmd: 'flatpak', args: ['run', 'net.lutris.Lutris'] }],
    });
    h.launchLutrisGame(7);
    assert.deepEqual(calls.spawn, [{
        appId: 'lutris-game-7', cmd: 'flatpak', args: ['run', 'net.lutris.Lutris', 'lutris:rungameid/7'], meta: undefined,
    }]);
});

// --- The 7 path-based emulators (the descriptor's `launch` field, lib/launchers/emulator-sources/) ---
//
// The same 3 cases for each: (1) missing `path` -> app-error, no spawn; (2) OK ->
// spawnGame with the full argument list + the `meta` (launch-time recorded "recently played":
// Ryujinx/Cemu/Dolphin/melonDS) or `undefined` (derived: PCSX2/PPSSPP/DuckStation, from their own
// playtime files); (3) starts WITHOUT a real id (titleId/serial/discId/gameId/gamecode) too,
// with a path-hash substitute id — a saved favorite's `params` carries no `id`, and not every
// format yields an id (non-ISO PS2, .pbp homebrew, .rvz, corrupt NDS header,
// broken cue/bin). New emulator = 1 row here.
const EMULATOR_CASES = [
    {
        kind: 'ryujinx',
        missing: { payload: { titleId: '010093801237C000' }, error: 'Missing Ryujinx ROM path', errorKey: 'err.ryujinxMissingPath' },
        ok: {
            payload: { path: '/roms/switch/metroid.xci', titleId: '010093801237C000', name: 'Metroid Dread', cover: '/c.jpg' },
            appId: 'ryujinx-game-010093801237C000',
            args: ['run', 'io.github.ryubing.Ryujinx', '/roms/switch/metroid.xci'],
            meta: {
                launcherId: 'ryujinx', key: 'ryujinx-game-010093801237C000', name: 'Metroid Dread', cover: '/c.jpg',
                kind: 'ryujinx', params: { path: '/roms/switch/metroid.xci', titleId: '010093801237C000' },
            },
        },
        noId: { payload: { path: '/roms/switch/party.xci', name: 'Super Mario Party Jamboree' }, pathArg: 2 },
    },
    {
        kind: 'pcsx2',
        missing: { payload: { serial: 'SCUS-97472' }, error: 'Missing PCSX2 disc image path', errorKey: 'err.pcsx2MissingPath' },
        ok: {
            payload: { path: '/roms/ps2/Shadow of the Colossus.iso', serial: 'SCUS-97472' },
            appId: 'pcsx2-game-SCUS-97472',
            args: ['run', 'net.pcsx2.PCSX2', '/roms/ps2/Shadow of the Colossus.iso'],
            meta: undefined,
        },
        noId: { payload: { path: '/roms/ps2/Game Two.cue' }, pathArg: 2 },
    },
    {
        kind: 'cemu',
        missing: { payload: { titleId: '0005000010143600' }, error: 'Missing Cemu game path', errorKey: 'err.cemuMissingPath' },
        ok: {
            payload: { path: '/mnt/Wiiu/Zelda', titleId: '0005000010143600', name: 'The Wind Waker HD', cover: '/c.png' },
            appId: 'cemu-game-0005000010143600',
            args: ['run', 'info.cemu.Cemu', '-f', '-g', '/mnt/Wiiu/Zelda'],
            meta: {
                launcherId: 'cemu', key: 'cemu-game-0005000010143600', name: 'The Wind Waker HD', cover: '/c.png',
                kind: 'cemu', params: { path: '/mnt/Wiiu/Zelda', titleId: '0005000010143600' },
            },
        },
        noId: { payload: { path: '/mnt/Wiiu/Unknown Game', name: 'Unknown Game' }, pathArg: 4 },
    },
    {
        kind: 'ppsspp',
        missing: { payload: { discId: 'ULES00789' }, error: 'Missing PPSSPP game path', errorKey: 'err.ppssppMissingPath' },
        ok: {
            payload: { path: '/roms/psp/Dragon Ball Z Shin Budokai 2.iso', discId: 'ULES00789' },
            appId: 'ppsspp-game-ULES00789',
            args: ['run', 'org.ppsspp.PPSSPP', '--fullscreen', '/roms/psp/Dragon Ball Z Shin Budokai 2.iso'],
            meta: undefined,
        },
        noId: { payload: { path: '/roms/psp/Homebrew/EBOOT.PBP' }, pathArg: 3 },
    },
    {
        kind: 'dolphin',
        missing: { payload: { gameId: 'SMNP77' }, error: 'Missing Dolphin disc image path', errorKey: 'err.dolphinMissingPath' },
        ok: {
            payload: { path: '/roms/wii/Mario.wbfs', gameId: 'SMNP77', name: 'New Super Mario Bros: Arcadia', cover: '/c.png' },
            appId: 'dolphin-game-SMNP77',
            args: ['run', 'org.DolphinEmu.dolphin-emu', '-b', '-e', '/roms/wii/Mario.wbfs', '-C', 'Dolphin.Display.Fullscreen=True'],
            meta: {
                launcherId: 'dolphin', key: 'dolphin-game-SMNP77', name: 'New Super Mario Bros: Arcadia', cover: '/c.png',
                kind: 'dolphin', params: { path: '/roms/wii/Mario.wbfs', gameId: 'SMNP77' },
            },
        },
        noId: { payload: { path: '/roms/wii/Unknown Game.rvz', name: 'Unknown Game' }, pathArg: 4 },
    },
    {
        kind: 'melonds',
        missing: { payload: { gamecode: 'A2SE' }, error: 'Missing melonDS ROM path', errorKey: 'err.melondsMissingPath' },
        ok: {
            payload: { path: '/roms/nds/DBZ.nds', gamecode: 'A2SE', name: 'Dragon Ball Z', cover: '/c.png' },
            appId: 'melonds-game-A2SE',
            args: ['run', 'net.kuribo64.melonDS', '--fullscreen', '/roms/nds/DBZ.nds'],
            meta: {
                launcherId: 'melonds', key: 'melonds-game-A2SE', name: 'Dragon Ball Z', cover: '/c.png',
                kind: 'melonds', params: { path: '/roms/nds/DBZ.nds', archiveEntry: null, gamecode: 'A2SE' },
            },
        },
        noId: { payload: { path: '/roms/nds/Unknown Game.nds', name: 'Unknown Game' }, pathArg: 3 },
    },
    {
        kind: 'duckstation',
        missing: { payload: { serial: 'SLUS-00821' }, error: 'Missing DuckStation disc image path', errorKey: 'err.duckstationMissingPath' },
        ok: {
            payload: { path: '/roms/ps1/Street Fighter Alpha 3 (USA).cue', serial: 'SLUS-00821' },
            appId: 'duckstation-game-SLUS-00821',
            args: ['run', 'org.duckstation.DuckStation', '-fullscreen', '-batch', '--', '/roms/ps1/Street Fighter Alpha 3 (USA).cue'],
            meta: undefined,
        },
        noId: { payload: { path: '/roms/ps1/Worms Armageddon.cue' }, pathArg: 5 },
    },
];

for (const c of EMULATOR_CASES) {
    test(`${c.kind} — missing path: app-error (${c.missing.errorKey}), no spawn`, async () => {
        const { h, calls } = makeHandlers();
        await h.launchEmulatorGame({ source: c.kind, ...c.missing.payload });
        assert.equal(calls.spawn.length, 0);
        assert.deepEqual(calls.sent, [{
            ch: 'app-error',
            payload: { appId: `${c.kind}-game`, error: c.missing.error, errorKey: c.missing.errorKey },
        }]);
    });

    test(`${c.kind} — OK: spawnGame flatpak ${c.ok.meta ? '+ meta' : 'without meta'}, the id from the real identifier`, async () => {
        const { h, calls } = makeHandlers();
        await h.launchEmulatorGame({ source: c.kind, ...c.ok.payload });
        // The payload's shown name rides along in `extra.name` (booked into `usage` — Settings → Playtime).
        const extra = c.ok.payload.name ? { extra: { name: c.ok.payload.name } } : {};
        assert.deepEqual(calls.spawn, [{ appId: c.ok.appId, cmd: 'flatpak', args: c.ok.args, meta: c.ok.meta, ...extra }]);
    });

    test(`${c.kind} — the ROM file does not exist: app-error (err.fileMissing, with file name), no spawn`, async () => {
        const { h, calls } = makeHandlers({ fileStatus: async () => 'missing' });
        await h.launchEmulatorGame({ source: c.kind, ...c.ok.payload });
        assert.equal(calls.spawn.length, 0);
        assert.equal(calls.sent.length, 1);
        const { payload } = calls.sent[0];
        assert.equal(payload.errorKey, 'err.fileMissing');
        assert.equal(payload.params.file, c.ok.payload.path.split('/').pop());
        assert.match(payload.error, new RegExp(c.ok.payload.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    });

    test(`${c.kind} — without a real identifier: does not throw, spawn goes with a path-hash id`, async () => {
        const { h, calls } = makeHandlers();
        await h.launchEmulatorGame({ source: c.kind, ...c.noId.payload });
        assert.equal(calls.spawn.length, 1);
        assert.match(calls.spawn[0].appId, new RegExp(`^${c.kind}-game-p:[0-9a-f]{16}$`));
        assert.equal(calls.spawn[0].args[c.noId.pathArg], c.noId.payload.path);
    });
}

// Native variant: the added launcher's `cmd` is not 'flatpak' →
// the same app args, without the `run <appid>` prefix, with the native binary.
for (const c of EMULATOR_CASES) {
    test(`${c.kind} — native launcher: <native cmd> + app args, without flatpak run`, async () => {
        const { h, calls } = makeHandlers({ getLaunchers: () => [{ id: c.kind, name: c.kind, cmd: `${c.kind}-bin`, args: [] }] });
        await h.launchEmulatorGame({ source: c.kind, ...c.ok.payload });
        assert.equal(calls.spawn.length, 1);
        assert.equal(calls.spawn[0].cmd, `${c.kind}-bin`);
        assert.deepEqual(calls.spawn[0].args, c.ok.args.slice(2));
    });
}

test('launchRetroarchGame / launchHeroicGame — with a native launcher it calls the native binary', async () => {
    const { h, calls } = makeHandlers({
        getLaunchers: () => [
            { id: 'retroarch', name: 'RetroArch', cmd: 'retroarch', args: [] },
            { id: 'heroic', name: 'Heroic', cmd: 'heroic', args: [] },
        ],
    });
    await h.launchRetroarchGame({ system: 'SNES', path: '/roms/snes/x.sfc' });
    await h.launchHeroicGame({ appName: 'abc', runner: 'legendary' });
    assert.deepEqual(calls.spawn[0], {
        appId: 'retroarch-game', cmd: 'retroarch', args: ['-L', '/cores/snes9x.so', '/roms/snes/x.sfc'], meta: undefined,
        extra: { romPath: '/roms/snes/x.sfc' },
    });
    assert.equal(calls.spawn[1].cmd, 'heroic');
    assert.deepEqual(calls.spawn[1].args, ['--no-gui', 'heroic://launch?appName=abc&runner=legendary']);
});

// ROM opened from a zip archive: `-a <inner file name>` AFTER `--fullscreen`, BEFORE the path.
test('melonds — OK, from a zip archive (archiveEntry): -a <inner file name> among the spawn args', async () => {
    const { h, calls } = makeHandlers();
    await h.launchEmulatorGame({
        source: 'melonds', path: '/roms/nds/Collection.zip', archiveEntry: 'Dragon Ball Z.nds', gamecode: 'A2SE', name: 'Dragon Ball Z',
    });
    assert.deepEqual(calls.spawn[0].args, [
        'run', 'net.kuribo64.melonDS', '--fullscreen', '-a', 'Dragon Ball Z.nds', '/roms/nds/Collection.zip',
    ]);
});

test('rpcs3 (id launch) — missing titleId: app-error (rpcs3MissingTitleId), no spawn', async () => {
    const { h, calls } = makeHandlers();
    await h.launchEmulatorGame({ source: 'rpcs3' });
    assert.equal(calls.spawn.length, 0);
    assert.deepEqual(calls.sent, [{
        ch: 'app-error',
        payload: { appId: 'rpcs3-game', error: 'Missing RPCS3 title ID', errorKey: 'err.rpcs3MissingTitleId' },
    }]);
});

// For RPCS3 "recently played" is derived from `persistent_settings.dat` (like
// Steam/PCSX2) — no `meta`/`recordRecentGame` call.
test('rpcs3 (id launch) — OK, no added RPCS3 launcher: native fallback, no meta', async () => {
    const { h, calls } = makeHandlers();
    await h.launchEmulatorGame({ source: 'rpcs3', titleId: 'BCES00510' });
    assert.deepEqual(calls.spawn, [{
        appId: 'rpcs3-game-BCES00510', cmd: 'rpcs3',
        args: ['%RPCS3_GAMEID%:BCES00510'], meta: undefined,
    }]);
});

test('rpcs3 (id launch) — OK, flatpak RPCS3 launcher added', async () => {
    const { h, calls } = makeHandlers({
        getLaunchers: () => [{ id: 'rpcs3', name: 'RPCS3', cmd: 'flatpak', args: ['run', 'net.rpcs3.RPCS3'] }],
    });
    await h.launchEmulatorGame({ source: 'rpcs3', titleId: 'BCES00510' });
    assert.deepEqual(calls.spawn, [{
        appId: 'rpcs3-game-BCES00510', cmd: 'flatpak',
        args: ['run', 'net.rpcs3.RPCS3', '%RPCS3_GAMEID%:BCES00510'], meta: undefined,
    }]);
});

// RecompLauncher: the game goes THROUGH it (`--bigpicture --play <id>` — that process waits for the game); "recently played" is
// derived from its `library.json` → no meta.
test('recomplauncher (id launch) — native AppImage (manual path), flatpak, not added (native fallback)', async () => {
    const native = makeHandlers({
        getLaunchers: () => [{ id: 'recomplauncher', name: 'RecompLauncher', cmd: '/home/u/Apps/RecompLauncher.AppImage', args: ['--bigpicture'] }],
    });
    await native.h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'zelda64recomp', name: 'Zelda 64: Recompiled' });
    assert.deepEqual(native.calls.spawn, [{
        appId: 'recomplauncher-game-zelda64recomp', cmd: '/home/u/Apps/RecompLauncher.AppImage',
        args: ['--bigpicture', '--play', 'zelda64recomp'], meta: undefined, extra: { name: 'Zelda 64: Recompiled' },
    }]);
    const flat = makeHandlers({
        getLaunchers: () => [{ id: 'recomplauncher', name: 'RecompLauncher', cmd: 'flatpak', args: ['run', 'com.recomplauncher.RecompLauncher'] }],
    });
    await flat.h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'cogbox--gow2' });
    assert.deepEqual(flat.calls.spawn[0].args, ['run', 'com.recomplauncher.RecompLauncher', '--bigpicture', '--play', 'cogbox--gow2']);
    const none = makeHandlers();
    await none.h.launchEmulatorGame({ source: 'recomplauncher', recompId: 'zelda64recomp' });
    assert.deepEqual([none.calls.spawn[0].cmd, none.calls.spawn[0].args], ['recomplauncher', ['--bigpicture', '--play', 'zelda64recomp']]);
});

test('recomplauncher (id launch) — missing / malformed id (an option-like or path-like value): app-error, no spawn', async () => {
    for (const recompId of [undefined, '', '--quit', '../x', 'a b', 'x'.repeat(121)]) {
        const { h, calls } = makeHandlers();
        await h.launchEmulatorGame({ source: 'recomplauncher', recompId });
        assert.equal(calls.spawn.length, 0, `${recompId}: must not launch`);
        assert.equal(calls.sent[0].payload.errorKey, 'err.recomplauncherMissingId');
    }
});

// The shown name goes to spawnGame's `extra.name` (the `usage` entry's name, Settings → Playtime): validated, a missing / non-string /
// overlong one is left out, an existing env is kept next to it.
test('launch handlers — the payload name rides in extra.name (Lutris, Steam), an invalid one is dropped', async () => {
    const { h, calls } = makeHandlers();
    h.launchLutrisGame({ id: 7, name: 'Diablo II' });
    h.launchLutrisGame({ id: 8, name: 42 });
    h.launchLutrisGame({ id: 9, name: 'x'.repeat(301) });
    await h.launchSteamGame({ appid: '620', name: 'Portal 2' });
    assert.deepEqual(calls.spawn.map((c) => [c.appId, c.extra]), [
        ['lutris-game-7', { name: 'Diablo II' }],
        ['lutris-game-8', undefined],
        ['lutris-game-9', undefined],
        ['steam-game-620', { name: 'Portal 2' }],
    ]);
});

// The one `launch-game` { kind, … } IPC: the table kinds to their handler, every other kind to the registry emulator launch.
test('launchGame — routes by kind: a store kind to its handler, a registry id to the emulator launch, anything else rejected', async () => {
    const steam = makeHandlers();
    await steam.h.launchGame({ kind: 'steam', appid: '620', name: 'Portal 2' });
    assert.equal(steam.calls.spawn[0].appId, 'steam-game-620');
    const rpcs3 = makeHandlers();
    await rpcs3.h.launchGame({ kind: 'rpcs3', titleId: 'BCES00510' });
    assert.equal(rpcs3.calls.spawn[0].appId, 'rpcs3-game-BCES00510');
    for (const payload of [{ kind: 'nope' }, { kind: '__proto__' }, { kind: 'constructor' }, {}, null, 'steam', ['steam']]) {
        const { h, calls } = makeHandlers();
        await h.launchGame(payload);
        assert.equal(calls.spawn.length, 0, `${JSON.stringify(payload)}: must not launch`);
        assert.equal(calls.sent[0].payload.errorKey, 'err.unknownGameSource', JSON.stringify(payload));
    }
});

// The registry emulators' launch: `source` whitelisted.
test('launchEmulatorGame — unknown / missing source: app-error (err.unknownGameSource), no spawn', async () => {
    for (const source of ['nope', undefined, '__proto__', 'steam']) {
        const { h, calls } = makeHandlers();
        await h.launchEmulatorGame({ source, path: '/x.iso' });
        assert.equal(calls.spawn.length, 0, `${source}: must not launch`);
        assert.equal(calls.sent[0].payload.errorKey, 'err.unknownGameSource');
    }
    const { h, calls } = makeHandlers();
    await h.launchEmulatorGame(null);
    assert.equal(calls.spawn.length, 0);
});

test('launchEmulatorGame — source: rpcs3 → the title-ID based RPCS3 handler', async () => {
    const { h, calls } = makeHandlers();
    await h.launchEmulatorGame({ source: 'rpcs3', titleId: 'BCES00510' });
    assert.equal(calls.spawn[0].appId, 'rpcs3-game-BCES00510');
});

test('launchRetroarchGame — the ROM file does not exist: err.fileMissing, no spawn', async () => {
    const { h, calls } = makeHandlers({ fileStatus: async () => 'missing' });
    await h.launchRetroarchGame({ system: 'SNES', path: '/roms/snes/zelda.sfc' });
    assert.equal(calls.spawn.length, 0);
    assert.equal(calls.sent[0].payload.errorKey, 'err.fileMissing');
    assert.deepEqual(calls.sent[0].payload.params, { file: 'zelda.sfc' });
});

test('launchRetroarchGame — the ROM folder does not answer (a sleeping NAS): err.fileUnreachable with the folder, no spawn', async () => {
    const { h, calls } = makeHandlers({ fileStatus: async () => 'unreachable' });
    await h.launchRetroarchGame({ system: 'SNES', path: '/mnt/nas/snes/zelda.sfc' });
    assert.equal(calls.spawn.length, 0);
    assert.equal(calls.sent[0].payload.errorKey, 'err.fileUnreachable');
    assert.deepEqual(calls.sent[0].payload.params, { folder: '/mnt/nas/snes' });
});

test('launchEmulatorGame — the file check itself could not run (`unknown`): the launch goes on', async () => {
    const { h, calls } = makeHandlers({ fileStatus: async () => 'unknown' });
    await h.launchEmulatorGame({ source: 'pcsx2', path: '/roms/ps2/game.iso' });
    assert.equal(calls.sent.length, 0);
    assert.equal(calls.spawn.length, 1);
});

test('launchRetroarchGame — a zipped ROM (`<zip>#<member>`): the ARCHIVE is checked, RetroArch gets the whole path', async () => {
    const rom = '/roms/sfc/American Gladiators (USA).zip#American Gladiators (USA).sfc';
    const checked = [];
    const ok = makeHandlers({ fileStatus: async (p) => { checked.push(p); return p === '/roms/sfc/American Gladiators (USA).zip' ? 'ok' : 'missing'; } });
    await ok.h.launchRetroarchGame({ system: 'SNES', path: rom });
    assert.deepEqual(checked, ['/roms/sfc/American Gladiators (USA).zip']);
    assert.deepEqual(ok.calls.spawn[0].args, ['run', 'org.libretro.RetroArch', '-L', '/cores/snes9x.so', rom]);
    // the archive itself is missing → err.fileMissing with the archive's name
    const missing = makeHandlers({ fileStatus: async () => 'missing' });
    await missing.h.launchRetroarchGame({ system: 'SNES', path: rom });
    assert.equal(missing.calls.spawn.length, 0);
    assert.deepEqual(missing.calls.sent[0].payload.params, { file: 'American Gladiators (USA).zip' });
});

// --- Custom ROM-folder source ---

test('launchCustomGame — the cmd/args of the launcher + the template, recent meta; a file outside the source / missing source: app-error', async () => {
    const { tmpDir, writeFile } = require('../helpers/fs.js');
    const root = tmpDir();
    const rom = writeFile(root, 'Zelda BotW.nsp', 'x');
    const outside = writeFile(tmpDir(), 'Other.nsp', 'x');
    const source = { launcherId: 'custom-citron', dirs: [root], exts: ['.nsp'], argsTemplate: '-f {rom}' };
    const launchers = () => [{ id: 'custom-citron', name: 'Citron', cmd: '/opt/citron.AppImage', args: ['--no-update'] }];
    const { h, calls } = makeHandlers({ getLaunchers: launchers, getCustomGameSources: () => [source] });
    await h.launchCustomGame({ launcherId: 'custom-citron', path: rom, name: 'Zelda BotW' });
    assert.equal(calls.spawn.length, 1);
    assert.equal(calls.spawn[0].cmd, '/opt/citron.AppImage');
    assert.deepEqual(calls.spawn[0].args, ['--no-update', '-f', rom]);
    assert.match(calls.spawn[0].appId, /^custom-game-p:[0-9a-f]{16}$/);
    assert.equal(calls.spawn[0].meta.launcherId, 'custom-citron');
    assert.deepEqual(calls.spawn[0].meta.params, { launcherId: 'custom-citron', path: rom });

    await h.launchCustomGame({ launcherId: 'custom-citron', path: outside });
    await h.launchCustomGame({ launcherId: 'missing', path: rom });
    await h.launchCustomGame({ launcherId: 'custom-citron' });
    assert.equal(calls.spawn.length, 1);
    assert.deepEqual(calls.sent.map((x) => x.payload.errorKey), ['err.customOutsideSource', 'err.customNoSource', 'err.customMissingPath']);
});

test('launchCustomGame — the source gate before the out-of-process existence check, which asks for a regular file', async () => {
    const asked = [];
    const fileStatus = async (p, o) => { asked.push({ p, o }); return 'missing'; };
    const source = { launcherId: 'custom-citron', dirs: ['/roms'], exts: ['.nsp'], argsTemplate: '{rom}' };
    const { h, calls } = makeHandlers({ fileStatus, getCustomGameSources: () => [source],
        getLaunchers: () => [{ id: 'custom-citron', name: 'Citron', cmd: '/opt/citron' }] });
    await h.launchCustomGame({ launcherId: 'custom-citron', path: '/elsewhere/x.nsp' });
    assert.deepEqual(asked, [], 'a path outside the source never reaches the file system');
    await h.launchCustomGame({ launcherId: 'custom-citron', path: '/roms/x.nsp' });
    assert.deepEqual(asked, [{ p: '/roms/x.nsp', o: { regularFile: true } }]);
    assert.equal(calls.spawn.length, 0);
    assert.equal(calls.sent.at(-1).payload.errorKey, 'err.fileMissing');
});

// --- Per-game launch options (lib/launch/launch-options.js) ---

test('launchEmulatorGame — the saved launch options go before the ROM, the env goes in `extra` (native)', async () => {
    const { h, spawned } = (() => {
        const spawned = [];
        const h = createLaunchHandlers({
            getLaunchers: () => [{ id: 'pcsx2', cmd: '/usr/bin/pcsx2-qt', args: [] }],
            spawnGame: (launch) => spawned.push(launch),
            switchToRunning: () => {}, isLauncherRunning: async () => ({ running: false }),
            corePathForSystem: () => null, isSteamRunning: () => false, log: () => {}, sendToRenderer: () => {},
            fileStatus: async () => 'ok',
            emulatorSources: { pcsx2: { launch: { args: (p) => ['run', 'net.pcsx2.PCSX2', '-batch', '--', p.path], gameId: () => 'g1', missingReason: 'x' } } },
            getLaunchOption: (key) => (key === 'pcsx2-game-g1' ? 'MANGOHUD=1 -nogui' : ''),
        });
        return { h, spawned };
    })();
    await h.launchEmulatorGame({ source: 'pcsx2', path: '/r.iso' });
    assert.equal(spawned.length, 1);
    const { appId, cmd, args, extra } = spawned[0];
    assert.equal(appId, 'pcsx2-game-g1');
    assert.equal(cmd, '/usr/bin/pcsx2-qt');
    assert.deepEqual(args, ['-batch', '-nogui', '--', '/r.iso']);
    assert.deepEqual(extra, { env: { MANGOHUD: '1' } });
});

test('launchEmulatorGame — an uninterpretable saved option is skipped, the launch goes without options', async () => {
    const spawned = [];
    const logs = [];
    const h = createLaunchHandlers({
        getLaunchers: () => [{ id: 'pcsx2', cmd: '/usr/bin/pcsx2-qt', args: [] }],
        spawnGame: (launch) => spawned.push(launch),
        switchToRunning: () => {}, isLauncherRunning: async () => ({ running: false }),
        corePathForSystem: () => null, isSteamRunning: () => false, log: (m) => logs.push(m), sendToRenderer: () => {},
        fileStatus: async () => 'ok',
        emulatorSources: { pcsx2: { launch: { args: (p) => ['run', 'net.pcsx2.PCSX2', p.path], gameId: () => 'g1', missingReason: 'x' } } },
        getLaunchOption: () => 'LD_PRELOAD=/evil.so',
    });
    await h.launchEmulatorGame({ source: 'pcsx2', path: '/r.iso' });
    assert.deepEqual(spawned[0].args, ['/r.iso']);
    assert.equal(spawned[0].extra, undefined);
    assert.ok(logs.some((l) => l.includes('Launch options skipped')));
});

// The emulator setup's starting config (lib/ipc/emu-setup-ipc.js `prepareEmulator`): the spawn waits for it ONLY when one is written.
function prepareHandlers(prepareEmulator) {
    const spawned = [];
    const h = createLaunchHandlers({
        getLaunchers: () => [{ id: 'pcsx2', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2'] }],
        spawnGame: (launch) => spawned.push(launch),
        switchToRunning: () => {}, isLauncherRunning: async () => ({ running: false }),
        corePathForSystem: () => null, isSteamRunning: () => false, log: () => {}, sendToRenderer: () => {},
        fileStatus: async () => 'ok',
        emulatorSources: { pcsx2: { launch: { args: (p) => ['run', 'net.pcsx2.PCSX2', p.path], gameId: () => 'g1', missingReason: 'x' } } },
        prepareEmulator,
    });
    return { h, spawned };
}

test('launchEmulatorGame — nothing to prepare: the spawn does not wait for it', async () => {
    const asked = [];
    const { h, spawned } = prepareHandlers((id) => { asked.push(id); return null; });
    await h.launchEmulatorGame({ source: 'pcsx2', path: '/r.iso' });
    assert.deepEqual(asked, ['pcsx2']);
    assert.equal(spawned.length, 1);
});

test('launchEmulatorGame / launchApp — a starting config being written: the spawn waits for it', async () => {
    let finish;
    const { h, spawned } = prepareHandlers(() => new Promise((r) => { finish = r; }));
    const pending = h.launchEmulatorGame({ source: 'pcsx2', path: '/r.iso' });
    await new Promise((resolve) => { setImmediate(resolve); }); // the game-file check answers, the starting config is being written
    assert.equal(spawned.length, 0);
    finish();
    await pending;
    assert.equal(spawned.length, 1);
    const app = prepareHandlers(() => Promise.resolve());
    await app.h.launchApp('pcsx2');
    assert.deepEqual(app.spawned.map((s) => s.appId), ['pcsx2']);
});

// --- resume-active-session: the renderer's strict flag reaches the controller only as a literal `true` ---

test('registerLaunchIpc — resume-active-session passes { strict } only for { strict: true }', async () => {
    const { registerLaunchIpc } = require('../../lib/ipc/launch-ipc.js');
    const { fakeIpcMain } = require('../helpers/ipc.js');
    const ipcMain = fakeIpcMain();
    const got = [];
    registerLaunchIpc({
        ipcMain, getLaunchers: () => [], spawnGame: () => {}, switchToRunning: () => {}, isLauncherRunning: async () => ({ running: false }),
        corePathForSystem: () => null, isSteamRunning: () => false, log: () => {}, sendToRenderer: () => {}, emulatorSources: {},
        cancelLaunch: async () => ({ killed: false }), getActiveSession: () => null,
        resumeActiveSession: async (opts) => { got.push(opts); return { ok: false, activated: false, hidden: false }; },
    });
    await ipcMain.invoke('resume-active-session', undefined);
    await ipcMain.invoke('resume-active-session', { strict: true });
    await ipcMain.invoke('resume-active-session', { strict: 'yes' });
    await ipcMain.invoke('resume-active-session', ['strict']);
    assert.deepEqual(got, [{ strict: false }, { strict: true }, { strict: false }, { strict: false }]);
});

// --- A cancel reaches a launch still being prepared (lib/launch/launch-requests.js) ---

test('registerLaunchIpc — a cancel while launch-app waits on its running check: no spawn afterwards; the next launch spawns', async () => {
    const { registerLaunchIpc } = require('../../lib/ipc/launch-ipc.js');
    const { fakeIpcMain } = require('../helpers/ipc.js');
    const ipcMain = fakeIpcMain();
    const spawned = [];
    let answer = () => {};
    registerLaunchIpc({
        ipcMain, getLaunchers: () => [{ id: 'heroic', name: 'Heroic', cmd: 'heroic', args: [] }],
        spawnGame: (l) => spawned.push(l.appId), switchToRunning: () => spawned.push('switch'),
        isLauncherRunning: () => new Promise((resolve) => { answer = () => resolve({ running: false, pid: null }); }),
        corePathForSystem: () => null, isSteamRunning: () => false, log: () => {}, sendToRenderer: () => {}, emulatorSources: {},
        cancelLaunch: async () => ({ killed: false }), getActiveSession: () => null,
        resumeActiveSession: async () => ({ ok: false, activated: false, hidden: false }),
    });
    const first = ipcMain.send('launch-app', 'heroic');
    await ipcMain.invoke('cancel-launch');
    answer();
    await first;
    assert.deepEqual(spawned, [], 'the cancelled launch did not spawn');
    const second = ipcMain.send('launch-app', 'heroic');
    answer();
    await second;
    assert.deepEqual(spawned, ['heroic']);
});

// --- A cancel on the loading screen of a launch still before its spawn (X1-1) + a stale request's replies (L5-1) ---

function cancelSetup() {
    const { registerLaunchIpc } = require('../../lib/ipc/launch-ipc.js');
    const { fakeIpcMain } = require('../helpers/ipc.js');
    const ipcMain = fakeIpcMain();
    const events = [];
    const pending = [];
    registerLaunchIpc({
        ipcMain, getLaunchers: () => [{ id: 'heroic', name: 'Heroic', cmd: 'heroic', args: [] }],
        spawnGame: (l) => events.push(`spawn ${l.appId}`), switchToRunning: () => events.push('switch'),
        isLauncherRunning: () => new Promise((resolve) => { pending.push(() => resolve({ running: false, pid: null })); }),
        corePathForSystem: () => null, isSteamRunning: () => false, log: () => {}, emulatorSources: {},
        sendToRenderer: (ch, p) => events.push(`${ch}${p && p.errorKey ? ` ${p.errorKey}` : ''}`),
        cancelLaunch: async (opts) => { events.push(`cancel ${JSON.stringify(opts)}`); return { killed: false }; },
        getActiveSession: () => null, resumeActiveSession: async () => ({ ok: false, activated: false, hidden: false }),
    });
    return { ipcMain, events, answerNext: () => pending.shift()() };
}

test('cancel-launch — the newest launch still preparing: the controller is told beforeSpawn (the tracked child is the previous game)', async () => {
    const { ipcMain, events, answerNext } = cancelSetup();
    const first = ipcMain.send('launch-app', 'heroic');
    answerNext();
    await first; // spawned: a cancel now stops it
    await ipcMain.invoke('cancel-launch');
    const second = ipcMain.send('launch-app', 'heroic');
    await ipcMain.invoke('cancel-launch'); // still waiting on its running check
    answerNext();
    await second;
    assert.deepEqual(events, ['spawn heroic', 'cancel {"beforeSpawn":false}', 'cancel {"beforeSpawn":true}']);
});

test('a stale request\'s late app-error is dropped — it must not tear down the newer launch\'s loading screen', async () => {
    const { ipcMain, events } = cancelSetup();
    const stale = ipcMain.send('launch-app', 'no-such-launcher-yet');
    await stale; // a non-stale reject still reaches the renderer
    assert.deepEqual(events, ['app-error err.unknownLauncher']);
    events.length = 0;
    const { registerLaunchIpc } = require('../../lib/ipc/launch-ipc.js');
    const { fakeIpcMain } = require('../helpers/ipc.js');
    const ipc2 = fakeIpcMain();
    let releaseCheck = () => {};
    const sent = [];
    registerLaunchIpc({
        ipcMain: ipc2, getLaunchers: () => [{ id: 'heroic', name: 'Heroic', cmd: 'heroic', args: [] }],
        spawnGame: (l) => sent.push(`spawn ${l.appId}`), switchToRunning: () => {}, isLauncherRunning: async () => ({ running: false }),
        corePathForSystem: () => null, isSteamRunning: () => false, log: () => {}, emulatorSources: {},
        fileStatus: () => new Promise((resolve) => { releaseCheck = () => resolve({ status: 'unreachable', dir: '/mnt/nas' }); }),
        sendToRenderer: (ch, p) => sent.push(`${ch}${p && p.errorKey ? ` ${p.errorKey}` : ''}`),
        cancelLaunch: async () => ({ killed: false }), getActiveSession: () => null,
        resumeActiveSession: async () => ({ ok: false, activated: false, hidden: false }),
    });
    const retro = ipc2.send('launch-game', { kind: 'retroarch', system: 'SNES', path: '/mnt/nas/snes/Mario.sfc' });
    await ipc2.invoke('cancel-launch');
    await ipc2.send('launch-app', 'heroic');
    releaseCheck();
    await retro;
    assert.deepEqual(sent, ['spawn heroic'], 'the stale ROM check\'s err.fileUnreachable is dropped');
});
