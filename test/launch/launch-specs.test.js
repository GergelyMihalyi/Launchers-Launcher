'use strict';

// lib/launch/launch-specs.js — the pure cmd/args builders of the launches (Steam, Heroic, RetroArch, Lutris, RPCS3, the native ↔
// flatpak variant) and the "recently played" meta of a registry emulator's launch.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    steamGameArgs, steamExecSpec, steamLaunchSpec, findSteamLauncher, steamAppId, heroicGameArgs, heroicMeta, retroarchGameArgs,
    lutrisGameArgs, lutrisLaunchSpec, lutrisGameId, rpcs3GameArgs, rpcs3LaunchSpec, variantExecSpec, emulatorRecentMeta, handsOverToClient,
} = require('../../lib/launch/launch-specs.js');
const { EMULATOR_REGISTRY } = require('../../shared/launcher-registry.js');

const registryEntry = (id) => EMULATOR_REGISTRY.find((e) => e.id === id);

// --- Pure argument builders ---

test('steamGameArgs — -gamepadui -tenfoot + rungameid URI', async () => {
    assert.deepEqual(steamGameArgs('440'), ['-gamepadui', '-tenfoot', 'steam://rungameid/440']);
});

test('steamLaunchSpec — native vs flatpak Steam (launcher-model-v2 D)', async () => {
    assert.deepEqual(steamLaunchSpec({ id: 'steam', cmd: 'steam', args: ['-gamepadui', '-tenfoot'] }, '440'),
        { cmd: 'steam', args: ['-gamepadui', '-tenfoot', 'steam://rungameid/440'] });
    assert.deepEqual(
        steamLaunchSpec({ id: 'steam', cmd: 'flatpak', args: ['run', 'com.valvesoftware.Steam', '-tenfoot'] }, '440'),
        { cmd: 'flatpak', args: ['run', 'com.valvesoftware.Steam', '-gamepadui', '-tenfoot', 'steam://rungameid/440'] });
    // no steam launcher → native fallback
    assert.deepEqual(steamLaunchSpec(null, '440'),
        { cmd: 'steam', args: ['-gamepadui', '-tenfoot', 'steam://rungameid/440'] });
});

test('steamExecSpec — native vs flatpak Steam, with an arbitrary trailing argument list', async () => {
    assert.deepEqual(steamExecSpec({ id: 'steam', cmd: 'steam', args: [] }, ['steam://open/bigpicture']),
        { cmd: 'steam', args: ['steam://open/bigpicture'] });
    assert.deepEqual(
        steamExecSpec({ id: 'steam', cmd: 'flatpak', args: ['run', 'com.valvesoftware.Steam'] }, ['steam://open/bigpicture']),
        { cmd: 'flatpak', args: ['run', 'com.valvesoftware.Steam', 'steam://open/bigpicture'] });
    // no steam launcher → native fallback
    assert.deepEqual(steamExecSpec(null, ['steam://open/bigpicture']), { cmd: 'steam', args: ['steam://open/bigpicture'] });
});

test('findSteamLauncher — identifies by id/native cmd/flatpak appid, no match -> undefined', async () => {
    assert.equal(findSteamLauncher([{ id: 'heroic' }, { id: 'steam', cmd: 'steam', args: [] }]).id, 'steam');
    assert.equal(findSteamLauncher([{ id: 'x', cmd: 'steam', args: [] }]).cmd, 'steam');
    assert.equal(
        findSteamLauncher([{ id: 'y', cmd: 'flatpak', args: ['run', 'com.valvesoftware.Steam'] }]).id, 'y');
    assert.equal(findSteamLauncher([{ id: 'heroic' }]), undefined);
    assert.equal(findSteamLauncher([]), undefined);
    assert.equal(findSteamLauncher(null), undefined);
});

test('steamAppId / lutrisGameId — bare id OR { appid } / { id }; digits only (it goes into a URI), else null', async () => {
    assert.equal(steamAppId('440'), '440');
    assert.equal(steamAppId({ appid: '620', name: 'Portal 2' }), '620');
    assert.equal(steamAppId(620), '620');
    assert.equal(steamAppId(null), null);
    for (const bad of ['620/../../x', '620 -x', '', '-1', '1.5', 1.5, -3, { appid: 'steam://open' }, '1234567890123']) {
        assert.equal(steamAppId(bad), null, String(bad));
    }
    assert.equal(lutrisGameId({ id: 7 }), '7');
    assert.equal(lutrisGameId('12'), '12');
    assert.equal(lutrisGameId({ id: '7;rm' }), null);
    assert.equal(lutrisGameId(undefined), null);
});

test('heroicGameArgs — flatpak run + --no-gui + deep-link, the values URI-encoded', async () => {
    assert.deepEqual(heroicGameArgs('1234', 'gog'), [
        'run', 'com.heroicgameslauncher.hgl', '--no-gui', 'heroic://launch?appName=1234&runner=gog',
    ]);
    const link = heroicGameArgs('a&runner=x#y', 'legendary')[3];
    assert.equal(link, 'heroic://launch?appName=a%26runner%3Dx%23y&runner=legendary');
    assert.deepEqual([...new URL(link).searchParams], [['appName', 'a&runner=x#y'], ['runner', 'legendary']]);
});

test('heroicMeta — the 4th argument of spawnGame (launcherId heroic, key, params)', async () => {
    assert.deepEqual(heroicMeta('AbC', 'legendary', 'Hades', '/c.png'), {
        launcherId: 'heroic', key: 'heroic-game-AbC', name: 'Hades', cover: '/c.png', kind: 'heroic',
        params: { appName: 'AbC', runner: 'legendary' },
    });
});

test('retroarchGameArgs — flatpak run RetroArch -L <core> <rom>', async () => {
    assert.deepEqual(retroarchGameArgs('/x/snes9x.so', '/roms/a.sfc'), [
        'run', 'org.libretro.RetroArch', '-L', '/x/snes9x.so', '/roms/a.sfc',
    ]);
});

test('lutrisGameArgs — lutris:rungameid/<id> URI', async () => {
    assert.deepEqual(lutrisGameArgs(7), ['lutris:rungameid/7']);
});

test('handsOverToClient — the Steam / Lutris URIs (the client may already run), not a plain app or emulator launch', () => {
    assert.equal(handsOverToClient(steamGameArgs(620)), true);
    assert.equal(handsOverToClient(['run', 'com.valvesoftware.Steam', ...steamGameArgs(620)]), true);
    assert.equal(handsOverToClient(lutrisGameArgs(7)), true);
    assert.equal(handsOverToClient(['-gamepadui']), false, 'Steam started as a launcher: the process is the client itself');
    assert.equal(handsOverToClient(['run', 'net.pcsx2.PCSX2', '-batch', '/roms/x.iso']), false);
    assert.equal(handsOverToClient(undefined), false);
});

test('lutrisLaunchSpec — native vs flatpak Lutris (variant selector)', async () => {
    assert.deepEqual(lutrisLaunchSpec({ id: 'lutris', cmd: 'lutris', args: [] }, 7),
        { cmd: 'lutris', args: ['lutris:rungameid/7'] });
    assert.deepEqual(lutrisLaunchSpec({ id: 'lutris', cmd: 'flatpak', args: ['run', 'net.lutris.Lutris'] }, 7),
        { cmd: 'flatpak', args: ['run', 'net.lutris.Lutris', 'lutris:rungameid/7'] });
    // no lutris launcher → native fallback
    assert.deepEqual(lutrisLaunchSpec(null, 7), { cmd: 'lutris', args: ['lutris:rungameid/7'] });
});

test('lutrisGameId — bare id OR { id }, as its digits', async () => {
    assert.equal(lutrisGameId(7), '7');
    assert.equal(lutrisGameId({ id: 7, name: 'Hearthstone' }), '7');
    assert.equal(lutrisGameId(null), null);
});

// The params come from the registry's `launchParams`.
test('emulatorRecentMeta — source booked at launch time: launcherId/key/params from the registry, missing identifier → null', async () => {
    assert.deepEqual(emulatorRecentMeta(registryEntry('ryujinx'), '010093801237C000',
        { path: '/roms/x.xci', titleId: '010093801237C000', name: 'Metroid Dread', cover: '/c.jpg' }), {
        launcherId: 'ryujinx', key: 'ryujinx-game-010093801237C000', name: 'Metroid Dread', cover: '/c.jpg', kind: 'ryujinx',
        params: { path: '/roms/x.xci', titleId: '010093801237C000' },
    });
    assert.deepEqual(emulatorRecentMeta(registryEntry('cemu'), 'p:abc', { path: '/mnt/Wiiu/X', name: 'X', cover: null }), {
        launcherId: 'cemu', key: 'cemu-game-p:abc', name: 'X', cover: null, kind: 'cemu',
        params: { path: '/mnt/Wiiu/X', titleId: null },
    });
    assert.deepEqual(emulatorRecentMeta(registryEntry('dolphin'), 'p:abc', { path: '/roms/wii/x.rvz', name: 'X', cover: null }), {
        launcherId: 'dolphin', key: 'dolphin-game-p:abc', name: 'X', cover: null, kind: 'dolphin',
        params: { path: '/roms/wii/x.rvz', gameId: null },
    });
});

test('emulatorRecentMeta — melonDS: the plain recent meta (no kill-watch fields); source with derived recent: no meta', async () => {
    const p = { path: '/roms/nds/x.zip', archiveEntry: 'inner.nds', name: 'X', cover: null };
    assert.deepEqual(emulatorRecentMeta(registryEntry('melonds'), 'p:abc', p), {
        launcherId: 'melonds', key: 'melonds-game-p:abc', name: 'X', cover: null, kind: 'melonds',
        params: { path: '/roms/nds/x.zip', archiveEntry: 'inner.nds', gamecode: null },
    });
    for (const id of ['pcsx2', 'ppsspp', 'duckstation']) {
        assert.equal(emulatorRecentMeta(registryEntry(id), 'x', { path: '/r' }), undefined, id);
    }
});

test('rpcs3GameArgs — %RPCS3_GAMEID%:<titleId> (INTENTIONALLY no --no-gui)', async () => {
    assert.deepEqual(rpcs3GameArgs('BCES00510'), ['%RPCS3_GAMEID%:BCES00510']);
});

test('rpcs3LaunchSpec — native (AppImage) vs flatpak RPCS3', async () => {
    assert.deepEqual(rpcs3LaunchSpec({ id: 'rpcs3', cmd: 'rpcs3', args: [] }, 'BCES00510'),
        { cmd: 'rpcs3', args: ['%RPCS3_GAMEID%:BCES00510'] });
    assert.deepEqual(rpcs3LaunchSpec({ id: 'rpcs3', cmd: 'flatpak', args: ['run', 'net.rpcs3.RPCS3'] }, 'BCES00510'),
        { cmd: 'flatpak', args: ['run', 'net.rpcs3.RPCS3', '%RPCS3_GAMEID%:BCES00510'] });
    // no rpcs3 launcher → native fallback
    assert.deepEqual(rpcs3LaunchSpec(null, 'BCES00510'),
        { cmd: 'rpcs3', args: ['%RPCS3_GAMEID%:BCES00510'] });
});

test('variantExecSpec — a native launcher drops the `run <appid>` prefix; flatpak/no launcher → unchanged', async () => {
    const fa = ['run', 'org.libretro.RetroArch', '-L', '/c.so', '/r.sfc'];
    assert.deepEqual(variantExecSpec({ cmd: 'retroarch', args: [] }, fa), { cmd: 'retroarch', args: ['-L', '/c.so', '/r.sfc'] });
    assert.deepEqual(variantExecSpec({ cmd: 'flatpak', args: ['run', 'org.libretro.RetroArch'] }, fa), { cmd: 'flatpak', args: fa });
    assert.deepEqual(variantExecSpec(undefined, fa), { cmd: 'flatpak', args: fa });
});
