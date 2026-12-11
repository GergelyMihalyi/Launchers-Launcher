'use strict';

// lib/launcher-list/launcher-list.js — launcher list assembly + the customLaunchers/launcherOrder
// config keys. XDG_CONFIG_HOME pointed at a temp directory BEFORE the `require` (as in
// config.test.js), so the test does not touch the real user config.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { useTempConfigHome, tmpDir } = require('../helpers/fs.js');

const { reset } = useTempConfigHome('gl-xdg-');
const config = require('../../lib/config/config.js');
const launchersLib = require('../../lib/launcher-list/launcher-list.js');

test('isValidLauncher — requires every field of the schema', () => {
    assert.ok(launchersLib.isValidLauncher({
        id: 'steam', name: 'Steam', cmd: 'steam', args: ['-gamepadui'],
    }));
    assert.ok(!launchersLib.isValidLauncher({ id: 'steam', name: 'Steam', cmd: 'steam' })); // no args
    assert.ok(!launchersLib.isValidLauncher({ id: '', name: 'Steam', cmd: 'steam', args: [] })); // empty id
    assert.ok(!launchersLib.isValidLauncher({ id: 'x', name: 'X', cmd: 'x', args: [1] })); // non-string arg
    assert.ok(!launchersLib.isValidLauncher(null));
});

test('isAccentColor — only #rrggbb hex', () => {
    assert.ok(launchersLib.isAccentColor('#1a9fff'));
    assert.ok(launchersLib.isAccentColor('#ABCDEF'));
    assert.ok(!launchersLib.isAccentColor('#fff'));
    assert.ok(!launchersLib.isAccentColor('1a9fff'));
    assert.ok(!launchersLib.isAccentColor('red'));
    assert.ok(!launchersLib.isAccentColor(''));
    assert.ok(!launchersLib.isAccentColor(undefined));
});

test('readCustomLaunchers — takes over the accent if it is a valid hex; otherwise drops it', () => {
    reset();
    config.set('customLaunchers', [
        { id: 'good', name: 'Good', cmd: 'flatpak', args: ['run', 'x'], accent: '#123abc' },
        { id: 'rossz', name: 'Rossz', cmd: 'flatpak', args: ['run', 'y'], accent: 'lila' },
    ]);
    const list = launchersLib.readCustomLaunchers();
    assert.equal(list.find((l) => l.id === 'good').accent, '#123abc');
    assert.ok(!('accent' in list.find((l) => l.id === 'rossz')));
});

test('orderLaunchers — those not in the list go to the end, an unknown id is dropped', () => {
    const raw = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const ordered = launchersLib.orderLaunchers(['c', 'unknown', 'a'], raw);
    assert.deepEqual(ordered.map((l) => l.id), ['c', 'a', 'b']);
});

test('orderLaunchers — with an empty id list the original order stays', () => {
    const raw = [{ id: 'a' }, { id: 'b' }];
    assert.deepEqual(launchersLib.orderLaunchers([], raw).map((l) => l.id), ['a', 'b']);
});

test('applyAccentOverrides — a valid hex overrides, an invalid/missing one is skipped (roadmap 4.6)', () => {
    const list = [{ id: 'steam', accent: '#111111' }, { id: 'heroic' }, { id: 'retro', accent: '#222222' }];
    const out = launchersLib.applyAccentOverrides(list, { steam: '#1a9fff', heroic: 'not-hex', retro: null });
    assert.equal(out[0].accent, '#1a9fff'); // overridden
    assert.equal(out[1].accent, undefined); // bad hex -> none
    assert.equal(out[2].accent, '#222222'); // null -> the JSON default stays
    assert.notEqual(out, list); // fresh array
    assert.notEqual(out[0], list[0]); // fresh objects
});

test('applyAccentOverrides — no/bad map -> unchanged (copy)', () => {
    const list = [{ id: 'a', accent: '#000000' }];
    assert.deepEqual(launchersLib.applyAccentOverrides(list, null), list);
    assert.deepEqual(launchersLib.applyAccentOverrides(list, 'not-an-object'), list);
});

test('matchCatalogEntry — flatpak appid matching against the catalog (launcher-model-v2)', () => {
    const catalog = [
        { id: 'heroic', name: 'Heroic', cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl'], accent: '#ff6b3d' },
        { id: 'retroarch', name: 'RetroArch', cmd: 'flatpak', args: ['run', 'org.libretro.RetroArch'] },
    ];
    // added by hand, same appid, different name → returns the catalog entry
    const hit = launchersLib.matchCatalogEntry(
        { id: 'x', name: 'something', cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl'] }, catalog);
    assert.equal(hit && hit.id, 'heroic');

    assert.equal(launchersLib.matchCatalogEntry(
        { cmd: 'flatpak', args: ['run', 'com.example.Unknown'] }, catalog), null);
    assert.equal(launchersLib.matchCatalogEntry({ cmd: 'firefox', args: [] }, catalog), null); // not flatpak
    assert.equal(launchersLib.matchCatalogEntry(null, catalog), null);
});

test('checkLauncherPayload — flatpak/native/custom classification + normalization', () => {
    const catalog = [{ id: 'lutris', cmd: 'flatpak', args: ['run', 'net.lutris.Lutris'], nativeCmd: 'lutris' }];
    const chk = (p) => launchersLib.checkLauncherPayload({ id: 'x', name: 'X', args: [], ...p }, catalog);

    assert.equal(chk({ cmd: 'flatpak', args: ['run', 'org.foo.Bar', '--fullscreen'] }).kind, 'flatpak');
    assert.equal(chk({ cmd: 'flatpak', args: ['run', '--command=sh', 'org.foo.Bar'] }).ok, false);
    assert.equal(chk({ cmd: 'flatpak', args: ['run', 'not-an-appid'] }).ok, false);
    assert.equal(chk({ cmd: 'flatpak', args: ['kill', 'org.foo.Bar'] }).ok, false);

    assert.equal(chk({ cmd: 'lutris' }).kind, 'native');
    assert.equal(chk({ cmd: 'lutris', args: ['-c', 'x'] }).kind, 'custom'); // already custom with an arg → which check

    assert.equal(chk({ cmd: 'firefox', args: ['--kiosk'] }).kind, 'custom');
    assert.equal(chk({ cmd: '/opt/My Game/start' }).kind, 'custom');
    for (const bad of ['bash', '/usr/bin/zsh', 'python3.12', 'perl5', 'env', 'sudo', 'systemd-run', 'x;y', '$(id)', '../x', '-rf',
        'find', 'tar', 'git', '/usr/bin/gdb', 'konsole', 'xterm', 'gnome-terminal', 'kitty',
        // wrappers that exec their arguments, the ELF loader, flatpak by path (the `flatpak run <appid>` form check skipped)
        'mangohud', 'gamemoderun', 'gamescope', 'systemd-cat', 'systemd-inhibit', 'prlimit', 'time', 'setpriv', 'sg', 'ssh-agent', 'sed',
        'busctl', 'gdbus', 'dbus-send', '/lib64/ld-linux-x86-64.so.2', '/usr/lib64/ld-linux-x86-64.so.2', 'ld.so', '/usr/bin/flatpak']) {
        assert.equal(chk({ cmd: bad }).ok, false, bad);
    }
    assert.equal(chk({ cmd: '/usr/bin/flatpak', args: ['run', '--command=sh', 'org.foo.Bar', '-c', 'x'] }).ok, false);

    assert.equal(chk({ id: '../evil', cmd: 'firefox' }).ok, false);
    assert.equal(chk({ id: `custom-${'a'.repeat(60)}-2`, cmd: 'firefox' }).ok, true); // long name → long id
    const r = chk({ cmd: 'firefox', icon: 'file:///etc/passwd', accent: 'red', custom: false, extra: 1 });
    assert.deepEqual(r.entry, { id: 'x', name: 'X', hint: '', icon: '', cmd: 'firefox', args: [] });
    assert.equal(chk({ cmd: 'firefox', icon: 'assets/icons/steam.svg' }).entry.icon, 'assets/icons/steam.svg');
    assert.equal(launchersLib.checkLauncherPayload(null, catalog).ok, false);
});

// --- Native / flatpak variant ---
const DUAL_STEAM = {
    id: 'steam', name: 'Steam', cmd: 'flatpak', args: ['run', 'com.valvesoftware.Steam', '-gamepadui', '-tenfoot'],
    nativeCmd: 'steam', nativeArgs: ['-gamepadui', '-tenfoot'],
};

test('checkLauncherPayload — the native variant is accepted with the catalog `nativeArgs`, not with other args', () => {
    const chk = (args) => launchersLib.checkLauncherPayload({ id: 'steam', name: 'Steam', cmd: 'steam', args }, [DUAL_STEAM]);
    assert.equal(chk([]).kind, 'native');
    assert.equal(chk(['-gamepadui', '-tenfoot']).kind, 'native');
    assert.equal(chk(['-gamepadui']).kind, 'custom');                  // partial → custom (which check)
    assert.equal(chk(['-tenfoot', '-gamepadui']).kind, 'custom');      // order matters too
});

test('variantSpec / launcherVariantOf / isDualCatalogEntry', () => {
    assert.equal(launchersLib.isDualCatalogEntry(DUAL_STEAM), true);
    assert.equal(launchersLib.isDualCatalogEntry({ cmd: 'flatpak', args: ['run', 'a.b.c'] }), false);
    assert.equal(launchersLib.isDualCatalogEntry({ cmd: 'steam', nativeCmd: 'steam' }), false);
    assert.deepEqual(launchersLib.variantSpec(DUAL_STEAM, 'native'), { cmd: 'steam', args: ['-gamepadui', '-tenfoot'] });
    assert.deepEqual(launchersLib.variantSpec(DUAL_STEAM, 'flatpak'), { cmd: 'flatpak', args: DUAL_STEAM.args });
    // without nativeArgs (Lutris) → empty args
    assert.deepEqual(launchersLib.variantSpec({ ...DUAL_STEAM, nativeArgs: undefined }, 'native').args, []);

    const of = (l) => launchersLib.launcherVariantOf(l, DUAL_STEAM);
    assert.equal(of({ cmd: 'steam', args: [] }), 'native');
    assert.equal(of({ cmd: 'flatpak', args: ['run', 'com.valvesoftware.Steam'] }), 'flatpak');
    assert.equal(of({ cmd: 'flatpak', args: ['run', 'org.other.App'] }), null); // rewritten by hand
    assert.equal(of({ cmd: '/opt/steam/run.sh', args: [] }), null);
    assert.equal(of(undefined), null);
    assert.equal(launchersLib.launcherVariantOf({ cmd: 'steam', args: [] }, { id: 'x', cmd: 'steam', args: [] }), null);
});

test('pickLauncherVariant — one variant → that; both → the requested one, flatpak by default', () => {
    const pick = launchersLib.pickLauncherVariant;
    assert.equal(pick('native'), 'native');
    assert.equal(pick('native', 'flatpak'), 'native');
    assert.equal(pick('flatpak', 'native'), 'flatpak');
    assert.equal(pick(true, 'native'), 'flatpak');
    assert.equal(pick('both'), 'flatpak');
    assert.equal(pick('both', 'native'), 'native');
    assert.equal(pick(false), 'flatpak');
    assert.equal(pick(null, 'native'), 'flatpak');
});

test('planVariantRepairs — only if the added variant is missing, but the other one is present', () => {
    const nativeSteam = { id: 'steam', cmd: 'steam', args: ['-gamepadui', '-tenfoot'] };
    const flatpakSteam = { id: 'steam', cmd: 'flatpak', args: DUAL_STEAM.args };
    const plan = (l, inst) => launchersLib.planVariantRepairs([l], [DUAL_STEAM], { steam: inst });
    assert.deepEqual(plan(nativeSteam, 'flatpak'), [{ id: 'steam', from: 'native', to: 'flatpak' }]);
    assert.deepEqual(plan(flatpakSteam, 'native'), [{ id: 'steam', from: 'flatpak', to: 'native' }]);
    assert.deepEqual(plan(nativeSteam, 'native'), []);
    assert.deepEqual(plan(nativeSteam, 'both'), []);   // the user's decision stays
    assert.deepEqual(plan(nativeSteam, false), []);    // neither → we do not touch it
    assert.deepEqual(plan(nativeSteam, undefined), []); // detection failed
    assert.deepEqual(plan({ id: 'steam', cmd: '/opt/x', args: [] }, 'flatpak'), []); // rewritten by hand
    assert.deepEqual(launchersLib.planVariantRepairs([{ id: 'heroic', cmd: 'flatpak', args: ['run', 'a.b.c'] }],
        [DUAL_STEAM], { heroic: 'flatpak' }), []);
});

test('applyFlatpakRenames — an old (renamedFrom) app id is rewritten to the catalog\'s current one, the rest untouched', () => {
    const catalog = [{
        id: 'jellyfin', cmd: 'flatpak', args: ['run', 'org.jellyfin.JellyfinDesktop'],
        renamedFrom: ['com.github.iwalton3.jellyfin-media-player'],
    }];
    const old = { id: 'jellyfin', name: 'JF', cmd: 'flatpak', args: ['run', 'com.github.iwalton3.jellyfin-media-player', '--tv'] };
    const byHand = { id: 'flatpak-jmp', cmd: 'flatpak', args: ['run', 'com.github.iwalton3.jellyfin-media-player'] };
    const other = { id: 'kodi', cmd: 'flatpak', args: ['run', 'tv.kodi.Kodi'] };
    const native = { id: 'x', cmd: 'com.github.iwalton3.jellyfin-media-player', args: [] };
    const res = launchersLib.applyFlatpakRenames([old, byHand, other, native], catalog);
    assert.deepEqual(res.list[0], { ...old, args: ['run', 'org.jellyfin.JellyfinDesktop', '--tv'] });
    assert.deepEqual(res.list[1].args, ['run', 'org.jellyfin.JellyfinDesktop']);
    assert.equal(res.list[2], other);
    assert.equal(res.list[3], native);
    assert.deepEqual(res.renamed.map((r) => r.id), ['jellyfin', 'flatpak-jmp']);
    assert.deepEqual(old.args, ['run', 'com.github.iwalton3.jellyfin-media-player', '--tv']); // input not mutated
    assert.deepEqual(launchersLib.applyFlatpakRenames(res.list, catalog).renamed, []); // idempotent
});

test('applyFlatpakRenames — the real catalog: Jellyfin\'s old iwalton3 id maps to org.jellyfin.JellyfinDesktop', () => {
    const catalog = require('../../data/launcher-catalog.json');
    const { renamed } = launchersLib.applyFlatpakRenames(
        [{ id: 'jellyfin', cmd: 'flatpak', args: ['run', 'com.github.iwalton3.jellyfin-media-player'] }], catalog);
    assert.deepEqual(renamed, [{ id: 'jellyfin', from: 'com.github.iwalton3.jellyfin-media-player', to: 'org.jellyfin.JellyfinDesktop' }]);
});

test('readCustomLaunchers/writeCustomLaunchers — round trip on the config key', () => {
    reset();
    launchersLib.writeCustomLaunchers([
        { id: 'ryujinx', name: 'Ryujinx', hint: '', icon: '', cmd: 'flatpak', args: ['run', 'io.github.ryubing.Ryujinx'], custom: true },
    ]);
    const list = launchersLib.readCustomLaunchers();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 'ryujinx');
    assert.equal(list[0].custom, true);
});

test('readCustomLaunchers — filters out invalid entries', () => {
    reset();
    config.set('customLaunchers', [
        { id: 'ok', name: 'OK', cmd: 'flatpak', args: ['run', 'x'] },
        { id: 'bad', name: 'Bad' }, // no cmd/args
    ]);
    const list = launchersLib.readCustomLaunchers();
    assert.deepEqual(list.map((l) => l.id), ['ok']);
});

test('readLauncherOrder/writeLauncherOrder — round trip on the config key', () => {
    reset();
    launchersLib.writeLauncherOrder(['steam', 'heroic']);
    assert.deepEqual(launchersLib.readLauncherOrder(), ['steam', 'heroic']);
});

test('detectLauncherInstall().installed — non-flatpak: <cmd> on PATH, an existing command gives true', async () => {
    assert.equal((await launchersLib.detectLauncherInstall({ cmd: 'ls', args: [] })).installed, true);
});

test('detectLauncherInstall().installed — a nonexistent command gives false (does not throw)', async () => {
    assert.equal((await launchersLib.detectLauncherInstall({ cmd: 'gl-nonexistent-command-xyz', args: [] })).installed, false);
});

// nativeCmd — dual-path entry: flatpak `cmd` + native `nativeCmd`. The flatpak appid is surely
// not installed on the test machine/CI, but the native `ls`/`which` is always available — so the
// "native-only" branch is testable deterministically without mocking. The "both" branch is
// covered by the pure `combineInstallState`.
test('detectLauncherInstall().installed — nativeCmd: native found, flatpak (fictitious appid) not -> "native"', async () => {
    const result = (await launchersLib.detectLauncherInstall({
        cmd: 'flatpak', args: ['run', 'gl.test.nonexistent.appid'], nativeCmd: 'ls',
    })).installed;
    assert.equal(result, 'native');
});

test('detectLauncherInstall().installed — nativeCmd: neither native nor flatpak -> false', async () => {
    const result = (await launchersLib.detectLauncherInstall({
        cmd: 'flatpak', args: ['run', 'gl.test.nonexistent.appid'], nativeCmd: 'gl-nonexistent-command-xyz',
    })).installed;
    assert.equal(result, false);
});

test('combineInstallState — both -> "both", only one -> that one, neither -> false', () => {
    assert.equal(launchersLib.combineInstallState(true, true), 'both');
    assert.equal(launchersLib.combineInstallState(true, false), 'native');
    assert.equal(launchersLib.combineInstallState(false, true), 'flatpak');
    assert.equal(launchersLib.combineInstallState(false, false), false);
});

test('nativeCmd candidate list — nativeCmdsOf / launcherVariantOf / checkLauncherPayload / variantSpec', () => {
    const e = { id: 'pcsx2', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2'], nativeCmd: ['pcsx2-qt', 'pcsx2'] };
    assert.deepEqual(launchersLib.nativeCmdsOf(e), ['pcsx2-qt', 'pcsx2']);
    assert.deepEqual(launchersLib.nativeCmdsOf({ nativeCmd: 'x' }), ['x']);
    assert.deepEqual(launchersLib.nativeCmdsOf({}), []);
    assert.equal(launchersLib.isDualCatalogEntry(e), true);
    assert.equal(launchersLib.launcherVariantOf({ cmd: 'pcsx2', args: [] }, e), 'native');
    assert.equal(launchersLib.checkLauncherPayload({ id: 'pcsx2', name: 'P', cmd: 'pcsx2', args: [] }, [e]).kind, 'native');
    assert.deepEqual(launchersLib.variantSpec(e, 'native'), { cmd: 'pcsx2-qt', args: [] });   // first candidate
    assert.deepEqual(launchersLib.variantSpec(e, 'native', 'pcsx2'), { cmd: 'pcsx2', args: [] }); // the one found
});

test('appVariantsFromLaunchers — the flatpak-appid → variant map of the added dual-path launchers', () => {
    const catalog = [
        DUAL_STEAM,
        { id: 'pcsx2', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2'], nativeCmd: ['pcsx2-qt', 'pcsx2'] },
        { id: 'heroic', cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl'] }, // not dual-path
    ];
    const list = [
        { id: 'steam', cmd: 'flatpak', args: DUAL_STEAM.args },
        { id: 'pcsx2', cmd: 'pcsx2', args: [] },
        { id: 'heroic', cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl'] },
        { id: 'custom-x', cmd: 'firefox', args: [] },
    ];
    assert.deepEqual(launchersLib.appVariantsFromLaunchers(list, catalog), {
        'com.valvesoftware.Steam': 'flatpak', 'net.pcsx2.PCSX2': 'native',
    });
});

test('detectLauncherInstall — candidate list: gives the first one on PATH (the live PATH)', async () => {
    const res = await launchersLib.detectLauncherInstall({
        cmd: 'flatpak', args: ['run', 'gl.test.nonexistent.appid'], nativeCmd: ['gl-nonexistent-command-xyz', 'ls'],
    });
    assert.deepEqual(res, { installed: 'native', nativeCmd: 'ls' });
});

test('detectLauncherInstalls — one `flatpak list` answers every flatpak entry; an unknown list falls back to asking per app', async (t) => {
    const flatpak = require('../../lib/flatpak/flatpak-cli.js');
    const list = t.mock.method(flatpak, 'installedFlatpakAppIds', async () => new Set(['gl.test.a']));
    const info = t.mock.method(flatpak, 'flatpakAppInstalled', async (id) => id === 'gl.test.b');
    const entries = [
        { id: 'a', cmd: 'flatpak', args: ['run', 'gl.test.a'] },
        { id: 'b', cmd: 'flatpak', args: ['run', 'gl.test.b'], nativeCmd: 'ls' },
        { id: 'c', cmd: 'gl-nonexistent-command-xyz', args: [] },
    ];
    assert.deepEqual((await launchersLib.detectLauncherInstalls(entries)).map((d) => d && d.installed), [true, 'native', false]);
    assert.equal(list.mock.callCount(), 1);
    assert.equal(info.mock.callCount(), 0, 'no `flatpak info` while the list is known');

    list.mock.mockImplementation(async () => null);
    assert.deepEqual((await launchersLib.detectLauncherInstalls(entries)).map((d) => d && d.installed), [false, 'both', false]);
    assert.equal(info.mock.callCount(), 2);
});

// --- Manually specified native launcher ---

function writeExe(dir, rel, mode = 0o755) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, '#!/bin/true\n');
    fs.chmodSync(full, mode);
    return full;
}

test('launcherPaths — write/read, absolute path only; the manual path is the VERY FIRST native candidate', () => {
    reset();
    const e = { id: 'ryujinx', cmd: 'flatpak', args: ['run', 'io.github.ryubing.Ryujinx'], nativeCmd: ['Ryujinx', 'ryujinx'] };
    assert.deepEqual(launchersLib.nativeCmdsOf(e), ['Ryujinx', 'ryujinx']);
    launchersLib.writeLauncherPath('ryujinx', '/opt/ryujinx/Ryujinx');
    config.set('launcherPaths', { ...config.get('launcherPaths', {}), bogus: 'relativ/ut' });
    assert.deepEqual(launchersLib.readLauncherPaths(), { ryujinx: '/opt/ryujinx/Ryujinx' });
    assert.deepEqual(launchersLib.nativeCmdsOf(e), ['/opt/ryujinx/Ryujinx', 'Ryujinx', 'ryujinx']);
    assert.equal(launchersLib.launcherVariantOf({ cmd: '/opt/ryujinx/Ryujinx', args: [] }, e), 'native');
    assert.equal(launchersLib.checkLauncherPayload({ id: 'ryujinx', name: 'R', cmd: '/opt/ryujinx/Ryujinx', args: [] }, [e]).kind, 'native');
    launchersLib.writeLauncherPath('ryujinx', null);
    assert.deepEqual(launchersLib.readLauncherPaths(), {});
    reset();
});

test('checkLauncherExecutable — existing, executable, plain file; not an interpreter', () => {
    const dir = tmpDir('gl-lp-');
    assert.equal(launchersLib.checkLauncherExecutable(writeExe(dir, 'Ryujinx')).ok, true);
    assert.equal(launchersLib.checkLauncherExecutable(writeExe(dir, 'notexec', 0o644)).reason, 'not executable');
    assert.equal(launchersLib.checkLauncherExecutable(dir).reason, 'not a file');
    assert.equal(launchersLib.checkLauncherExecutable(path.join(dir, 'missing')).reason, 'does not exist');
    assert.equal(launchersLib.checkLauncherExecutable('relativ').ok, false);
    assert.equal(launchersLib.checkLauncherExecutable(writeExe(dir, 'bash')).ok, false);
    assert.equal(launchersLib.checkLauncherExecutable(writeExe(dir, 'python3')).ok, false);
    assert.equal(launchersLib.checkLauncherExecutable(writeExe(dir, 'flatpak')).ok, false);
    const alias = path.join(dir, 'MyGame');
    fs.symlinkSync(writeExe(dir, 'zsh'), alias); // a game-like name pointing at a shell
    assert.equal(launchersLib.checkLauncherExecutable(alias).ok, false);
});

test('findLauncherExecutables — match by name (case), AppImage with the id, 1 level deep, newer version first', () => {
    const dir = tmpDir('gl-lp-');
    const e = { id: 'ryujinx', name: 'Ryujinx', nativeCmd: ['Ryujinx', 'ryujinx'] };
    writeExe(dir, 'publish/ryujinx');
    writeExe(dir, 'Ryujinx-1.2.9-x86_64.AppImage');
    writeExe(dir, 'Ryujinx-1.2.10-x86_64.AppImage');
    writeExe(dir, 'Masik-1.0.AppImage');
    writeExe(dir, 'readme.txt', 0o644);
    writeExe(dir, 'a/b/Ryujinx'); // 2 levels deep → skipped
    const res = launchersLib.findLauncherExecutables(dir, e);
    assert.equal(res.guess, false);
    assert.deepEqual(res.items.map((i) => i.name), [
        path.join('publish', 'ryujinx'), 'Ryujinx-1.2.10-x86_64.AppImage', 'Ryujinx-1.2.9-x86_64.AppImage',
    ]);
    assert.equal(res.items[0].path, path.join(dir, 'publish', 'ryujinx'));
});

// A browser download: an AppImage (ELF + `AI\x02` at offset 8) WITHOUT the executable bit.
function writeDownloadedAppImage(dir, rel) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0x41, 0x49, 2]), Buffer.alloc(64)]));
    fs.chmodSync(full, 0o644);
    return full;
}

test('a downloaded (non-executable) AppImage: offered by findLauncherExecutables, u+x only once picked, only a real AppImage', () => {
    const dir = tmpDir('gl-lp-');
    const app = writeDownloadedAppImage(dir, 'RecompLauncher_0.90.0-beta.70_amd64.AppImage');
    const fake = writeExe(dir, 'Fake-RecompLauncher.AppImage', 0o644); // a shell script named .AppImage
    const e = { id: 'recomplauncher', name: 'RecompLauncher', nativeCmd: 'recomplauncher' };
    assert.deepEqual(launchersLib.findLauncherExecutables(dir, e).items.map((i) => i.path), [app]);
    assert.equal(launchersLib.checkLauncherExecutable(app).ok, false); // listing changed nothing
    assert.equal(launchersLib.isPendingAppImage(fake), false);
    assert.equal(launchersLib.makeAppImageExecutable(fake), false);
    assert.equal(fs.statSync(fake).mode & 0o111, 0);
    const logs = [];
    assert.equal(launchersLib.makeAppImageExecutable(app, (m) => logs.push(m)), true);
    assert.equal(fs.statSync(app).mode & 0o777, 0o744);
    assert.equal(launchersLib.checkLauncherExecutable(app).ok, true);
    assert.match(logs[0], /made executable/);
    assert.equal(launchersLib.makeAppImageExecutable(app), false); // already executable → untouched
    assert.equal(launchersLib.makeAppImageExecutable('relative.AppImage'), false);
});

test('findLauncherExecutables — nothing by name: the executable files of the folder (guess); empty/nonexistent folder → empty', () => {
    const dir = tmpDir('gl-lp-');
    writeExe(dir, 'start-emu');
    writeExe(dir, 'sub/other');
    const res = launchersLib.findLauncherExecutables(dir, { id: 'cemu', name: 'Cemu', nativeCmd: ['cemu', 'Cemu'] });
    assert.equal(res.guess, true);
    assert.deepEqual(res.items.map((i) => i.name), ['start-emu']);
    assert.deepEqual(launchersLib.findLauncherExecutables(path.join(dir, 'missing'), { id: 'x', name: 'X', nativeCmd: 'x' }).items, []);
});

test('applyCategories / defaultCategoryOf — catalog default by id / flatpak appid / native binary, valid user choice wins', () => {
    const catalog = [
        { id: 'dolphin', cmd: 'flatpak', args: ['run', 'org.DolphinEmu.dolphin-emu'], nativeCmd: 'dolphin-emu', category: 'emulator' },
        { id: 'kodi', cmd: 'flatpak', args: ['run', 'tv.kodi.Kodi'], nativeCmd: 'kodi', category: 'media' },
    ];
    const list = [
        { id: 'dolphin', cmd: 'dolphin-emu', args: [] },
        { id: 'flatpak-tv.kodi.Kodi', cmd: 'flatpak', args: ['run', 'tv.kodi.Kodi'] },
        { id: 'custom-kodi', cmd: 'kodi', args: [] },
        { id: 'custom-x', cmd: 'x', args: [] },
    ];
    const sections = [{ id: 'section-a', name: 'A', icon: 'star' }];
    const out = launchersLib.applyCategories(list, catalog, { 'custom-x': 'section-a', dolphin: 'bogus' }, sections);
    assert.deepEqual(out.map((l) => l.category), ['emulator', 'media', 'media', 'section-a']);
    assert.equal(list[0].category, undefined); // no mutation
    assert.equal(launchersLib.applyCategories(list, catalog, { 'custom-x': 'section-gone' }, [])[3].category, 'launcher');
});

test('readCustomSections — validated (id form, name, icon whitelist, no duplicates)', () => {
    reset();
    config.set('customSections', [
        { id: 'section-a', name: ' A ', icon: 'heart' }, { id: 'section-a', name: 'dup', icon: 'star' },
        { id: 'bad id', name: 'x' }, { id: 'section-b', name: '', icon: 'star' }, { id: 'section-c', name: 'C', icon: 'nope' }, 'junk',
    ]);
    assert.deepEqual(launchersLib.readCustomSections(), [
        { id: 'section-a', name: 'A', icon: 'heart' }, { id: 'section-c', name: 'C', icon: 'star' },
    ]);
    assert.ok(launchersLib.isCategory('section-c', launchersLib.readCustomSections()));
    assert.ok(!launchersLib.isCategory('section-zzz', launchersLib.readCustomSections()));
    assert.notEqual(launchersLib.newSectionId([{ id: 'section-' + (5).toString(36) }], 5), 'section-5');
});
