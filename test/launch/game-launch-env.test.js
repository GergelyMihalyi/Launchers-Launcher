'use strict';

// lib/launch/game-launch-env.js — the user's launch options + the generated per-feature env (frame generation, MangoHud) into one spawn command,
// and the launchers whose games can get those features.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createGameLaunchEnv, envFeatureLaunchers } = require('../../lib/launch/game-launch-env.js');

const FG = { LSFGVK_ENV: '1', LSFGVK_MULTIPLIER: '2' };
const make = (options, fg) => {
    const lines = [];
    const fn = createGameLaunchEnv({ getLaunchOption: () => options, envProviders: [() => fg], log: (m) => lines.push(m) });
    return { fn, lines };
};

test('nothing set → the spec unchanged, no extra', () => {
    const { fn } = make('', {});
    assert.deepEqual(fn('k', { cmd: 'pcsx2', args: ['/r.iso'] }, '/r.iso'), { cmd: 'pcsx2', args: ['/r.iso'], generated: false });
});

test('userOptions: false — only the generated env (+ extraEnv), the saved options are not read', () => {
    const { fn } = make('MANGOHUD=0 --fullscreen', {});
    const spec = { cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl', '--no-gui', 'heroic://x'] };
    assert.deepEqual(fn('k', spec, null, { userOptions: false }), { ...spec, generated: false });
    assert.deepEqual(fn('k', spec, null, { userOptions: false, extraEnv: { DXVK_FRAME_RATE: '60' } }), {
        cmd: 'flatpak', args: ['run', '--env=DXVK_FRAME_RATE=60', 'com.heroicgameslauncher.hgl', '--no-gui', 'heroic://x'], extra: undefined,
        generated: true,
    });
});

test('frame gen only — native: spawn env; flatpak: --env= before the app id', () => {
    const { fn } = make('', FG);
    assert.deepEqual(fn('k', { cmd: 'pcsx2', args: ['/r.iso'] }, '/r.iso'), { cmd: 'pcsx2', args: ['/r.iso'], extra: { env: FG }, generated: true });
    assert.deepEqual(fn('k', { cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2', '/r.iso'] }, '/r.iso'), {
        cmd: 'flatpak', args: ['run', '--env=LSFGVK_ENV=1', '--env=LSFGVK_MULTIPLIER=2', 'net.pcsx2.PCSX2', '/r.iso'], extra: undefined,
        generated: true,
    });
});

test('options + frame gen merged; the user\'s own env wins', () => {
    const { fn } = make('LSFGVK_MULTIPLIER=4 MANGOHUD=1 --fullscreen', FG);
    const r = fn('k', { cmd: 'pcsx2', args: ['/r.iso'] }, '/r.iso');
    assert.deepEqual(r.args, ['--fullscreen', '/r.iso']);
    assert.deepEqual(r.extra, { env: { LSFGVK_ENV: '1', LSFGVK_MULTIPLIER: '4', MANGOHUD: '1' } });
});

test('unparseable options are skipped (logged), the frame-gen env still applies', () => {
    const { fn, lines } = make('LD_PRELOAD=/x.so', FG);
    const r = fn('k', { cmd: 'pcsx2', args: ['/r.iso'] }, '/r.iso');
    assert.deepEqual(r.extra, { env: FG });
    assert.ok(lines.some((l) => l.startsWith('Launch options skipped (k)')));
});

test('a Zink game with frame generation + a cap → the output limit through MangoHud (hidden when it is off), logged', () => {
    const { fn, lines } = make('', { MESA_LOADER_DRIVER_OVERRIDE: 'zink', ...FG });
    const r = fn('k', { cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl', 'heroic://x'] }, null, { userOptions: false, extraEnv: { DXVK_FRAME_RATE: '60' } });
    assert.ok(r.args.includes('--env=MANGOHUD=1'));
    assert.ok(r.args.includes('--env=MANGOHUD_CONFIG=no_display,fps_limit=120'));
    assert.ok(lines.some((l) => l.includes('Zink — FPS cap through MangoHud (fps_limit=120)')));
});

const LAUNCHERS = [
    { id: 'steam', name: 'Steam', cmd: 'steam', args: [] },
    { id: 'pcsx2', name: 'PCSX2', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2'] },
    { id: 'rpcs3', name: 'RPCS3', cmd: 'rpcs3', args: [] },
    { id: 'retroarch', name: 'RetroArch', cmd: 'retroarch', args: [] },
    { id: 'custom-x', name: 'X', cmd: 'x', args: [] },
];

test('envFeatureLaunchers — registry emulators (not RPCS3) + the `freshEnv` sources + RetroArch + Heroic + Steam + custom-source launchers', () => {
    assert.deepEqual(envFeatureLaunchers(LAUNCHERS, [{ launcherId: 'custom-x' }]).map((l) => l.id), ['steam', 'pcsx2', 'retroarch', 'custom-x']);
    const more = [...LAUNCHERS, { id: 'heroic', name: 'Heroic', cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl'] },
        { id: 'recomplauncher', name: 'RecompLauncher', cmd: '/a/RecompLauncher.AppImage', args: [] }, { id: 'lutris', name: 'Lutris', cmd: 'lutris', args: [] }];
    assert.deepEqual(envFeatureLaunchers(more, []).map((l) => l.id), ['steam', 'pcsx2', 'retroarch', 'heroic', 'recomplauncher']);
});
