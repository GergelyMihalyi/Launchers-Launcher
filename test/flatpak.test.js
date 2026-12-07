'use strict';

// lib/flatpak.js — the pure parsers of the flatpak helpers.
// The `ps`/`list`/`info`/`kill`/`install` calls need a live `flatpak` binary — not
// tested (like `cec.js`/`bluetooth.js`).

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    flatpakRunAppId, catalogAppId, parseFlatpakPs, parseFlatpakAppList, parseFlatpakInstalledApps,
    flatpakErrorLine,
    parseFlatpakPermissions, parseFlatpakSandboxes, parseFlatpakAppVersions, runFlatpak,
    parseVulkanLayerBranch, parseVulkanLayerBranches, isFlatpakBranch, createVulkanLayerExtension,
} = require('../lib/flatpak.js');

const FLATPAK_PS = [
    'io.dbeaver.DBeaverCommunity\t34717',
    'com.google.Chrome\t24830',
    'org.libretro.RetroArch\t51002',
].join('\n');

test('flatpakRunAppId — the item after `run`, otherwise null', () => {
    assert.equal(flatpakRunAppId(['run', 'org.foo.Bar', '--x']), 'org.foo.Bar');
    assert.equal(flatpakRunAppId(['--x']), null);
    assert.equal(flatpakRunAppId(['run']), null);
    assert.equal(flatpakRunAppId(null), null);
});

test('catalogAppId', () => {
    assert.equal(catalogAppId({ cmd: 'flatpak', args: ['run', 'net.lutris.Lutris'] }), 'net.lutris.Lutris');
    assert.equal(catalogAppId({ args: ['run', '--branch=stable', 'org.foo.Bar'] }), '--branch=stable'); // known limitation
    assert.equal(catalogAppId({ args: [] }), undefined);
});

test('parseFlatpakPs — gives the PID of the searched appid', () => {
    assert.equal(parseFlatpakPs(FLATPAK_PS, 'org.libretro.RetroArch'), 51002);
    assert.equal(parseFlatpakPs(FLATPAK_PS, 'com.google.Chrome'), 24830);
});

test('parseFlatpakAppList — appids per line (lines without a `.` / empty lines are dropped)', () => {
    assert.deepEqual(
        parseFlatpakAppList('org.libretro.RetroArch\ncom.google.Chrome\n\nrossz-sor\n'),
        ['org.libretro.RetroArch', 'com.google.Chrome'],
    );
    assert.deepEqual(parseFlatpakAppList(''), []);
});

test('parseFlatpakPs — null for a non-running appid', () => {
    assert.equal(parseFlatpakPs(FLATPAK_PS, 'com.heroicgameslauncher.hgl'), null);
    assert.equal(parseFlatpakPs('', 'anything'), null);
});

test('parseFlatpakInstalledApps — tab-separated "application\\tname" rows (launcher-model-v2 C)', () => {
    const out = parseFlatpakInstalledApps(
        'com.heroicgameslauncher.hgl\tHeroic Games Launcher\norg.libretro.RetroArch\tRetroArch\nheader junk\n');
    assert.deepEqual(out, [
        { appId: 'com.heroicgameslauncher.hgl', name: 'Heroic Games Launcher' },
        { appId: 'org.libretro.RetroArch', name: 'RetroArch' },
    ]);
    // row without a name → appId is the name
    assert.deepEqual(parseFlatpakInstalledApps('org.x.Y'), [{ appId: 'org.x.Y', name: 'org.x.Y' }]);
    assert.deepEqual(parseFlatpakInstalledApps(''), []);
});

test('flatpakErrorLine — returns the error:/hiba: line, without the prefix', () => {
    assert.equal(flatpakErrorLine('Looking for matches…\nerror: Nothing matches com.x.Y in remote flathub'),
        'Nothing matches com.x.Y in remote flathub');
    assert.equal(flatpakErrorLine('hiba: Nem található\n'), 'Nem található');
    // no explicit error → the last non-empty line
    assert.equal(flatpakErrorLine('a\nb\n\n'), 'b');
    assert.equal(flatpakErrorLine(''), '');
});

// `flatpak info --show-permissions` (including overrides) — keyfile shape; for the ROM-folder access
// warning (lib/launchers/rom-access.js).
test('parseFlatpakPermissions — the filesystems line of [Context], sections; the filesystems of another section does not count', () => {
    const text = [
        '[Context]',
        'shared=network;ipc;',
        'sockets=x11;wayland;pulseaudio;',
        'filesystems=xdg-run/gvfs;host:ro;~/Games;!home;/mnt/roms:rw;',
        '',
        '[Session Bus Policy]',
        'org.freedesktop.Flatpak=talk',
        'filesystems=/nem/ez',
        '',
    ].join('\n');
    assert.deepEqual(parseFlatpakPermissions(text), {
        sections: ['Context', 'Session Bus Policy'],
        filesystems: ['xdg-run/gvfs', 'host:ro', '~/Games', '!home', '/mnt/roms:rw'],
    });
});

test('parseFlatpakPermissions — empty / no-filesystems / garbage output', () => {
    assert.deepEqual(parseFlatpakPermissions(''), { sections: [], filesystems: [] });
    assert.deepEqual(parseFlatpakPermissions(null), { sections: [], filesystems: [] });
    assert.deepEqual(parseFlatpakPermissions('[Context]\nshared=network;\n'), { sections: ['Context'], filesystems: [] });
    assert.deepEqual(parseFlatpakPermissions('error: app/x not installed'), { sections: [], filesystems: [] });
});

test('parseFlatpakSandboxes — application / pid / child-pid rows, header and junk skipped', () => {
    const out = 'Application\tPID\tChild-PID\nnet.pcsx2.PCSX2\t4100\t4115\norg.libretro.RetroArch\t5000\t5012\nbroken\tx\t1\n';
    assert.deepEqual(parseFlatpakSandboxes(out), [
        { appId: 'net.pcsx2.PCSX2', pid: 4100, childPid: 4115 },
        { appId: 'org.libretro.RetroArch', pid: 5000, childPid: 5012 },
    ]);
    assert.deepEqual(parseFlatpakSandboxes(''), []);
    assert.deepEqual(parseFlatpakSandboxes(null), []);
});

test('parseFlatpakAppVersions — tab-separated "application\\tinstallation\\tversion" rows; header / junk skipped, missing version = empty', () => {
    const out = parseFlatpakAppVersions('Application ID\tInstallation\tVersion\nnet.pcsx2.PCSX2\tuser\tv2.8.2\norg.libretro.RetroArch\tsystem\t\njunk\n');
    assert.deepEqual(out, [
        { appId: 'net.pcsx2.PCSX2', installation: 'user', version: 'v2.8.2' },
        { appId: 'org.libretro.RetroArch', installation: 'system', version: '' },
    ]);
    assert.deepEqual(parseFlatpakAppVersions(''), []);
});

test('runFlatpak — an already aborted signal resolves at once with aborted, without spawning', async () => {
    const ac = new AbortController();
    ac.abort();
    const res = await runFlatpak(['--version'], null, 5000, ac.signal);
    assert.equal(res.aborted, true);
    assert.equal(res.code, -1);
});

// Real shapes (machine, 2026-12-02): freedesktop 26.08 has spaces around `=`, the KDE runtime has none.
const FDO_META = `[Runtime]\nname=org.freedesktop.Platform\n\n[Extension org.freedesktop.Platform.GL]\nversion=1.4\n\n`
    + `[Extension org.freedesktop.Platform.VulkanLayer]\nversion = 26.08\ndirectory = lib/extensions/vulkan\n`;
const KDE_META = `[Runtime]\nname=org.kde.Platform\n[Extension org.freedesktop.Platform.VulkanLayer]\nversion=25.08\ndirectory=lib/extensions/vulkan\n`;

test('parseVulkanLayerBranch — both spacings, `versions` list, other sections ignored, missing → null', () => {
    assert.equal(parseVulkanLayerBranch(FDO_META), '26.08');
    assert.equal(parseVulkanLayerBranch(KDE_META), '25.08');
    assert.equal(parseVulkanLayerBranch('[Extension org.freedesktop.Platform.VulkanLayer]\nversions=24.08;23.08\n'), '24.08');
    assert.equal(parseVulkanLayerBranch('[Extension org.freedesktop.Platform.GL]\nversion=1.4\n'), null);
    assert.deepEqual(parseVulkanLayerBranches(''), []);
});

test('isFlatpakBranch', () => {
    assert.ok(isFlatpakBranch('25.08') && isFlatpakBranch('stable'));
    for (const bad of ['', '--user', '25.08 x', 'a/b', null, 5]) assert.equal(isFlatpakBranch(bad), false, String(bad));
});

test('createVulkanLayerExtension — ref, the runtime\'s branch, installed check, install args', async () => {
    const calls = [];
    const exec = async (cmd, args) => {
        calls.push(args.join(' '));
        if (args[1] === '--show-runtime') return { stdout: 'org.kde.Platform/x86_64/6.10\n' };
        if (args[1] === '--show-metadata') return { stdout: KDE_META };
        if (args[1] === 'org.freedesktop.Platform.VulkanLayer.MangoHud//25.08') return { stdout: '' };
        throw new Error('not installed');
    };
    const runs = [];
    const run = async (args) => { runs.push(args); return { code: 0, out: '' }; };
    const ext = createVulkanLayerExtension({ extension: 'org.freedesktop.Platform.VulkanLayer.MangoHud', tag: 't', exec, run });
    assert.equal(ext.ref('25.08'), 'org.freedesktop.Platform.VulkanLayer.MangoHud//25.08');
    assert.equal(await ext.branchFor('net.pcsx2.PCSX2'), '25.08');
    assert.equal(await ext.installed('25.08'), true);
    assert.equal(await ext.installed('26.08'), false);
    assert.deepEqual(await ext.install('25.08'), { ok: true });
    assert.deepEqual(runs[1], ['install', '--user', '--noninteractive', 'flathub', 'org.freedesktop.Platform.VulkanLayer.MangoHud//25.08']);
    assert.equal((await ext.install('--user')).ok, false);
    assert.equal(runs.length, 2);
});

// A fake `flatpak` child for runFlatpak: `emit(text)` prints on stdout, `close(code)` exits; `killed` records the kill signal.
function fakeChild() {
    const { EventEmitter } = require('node:events');
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), killed: null });
    child.kill = (sig) => { child.killed = sig; };
    return child;
}

test('runFlatpak — idleMs: a run that keeps printing goes on; silence for idleMs → SIGKILL + stalled (not timedOut)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const child = fakeChild();
    const lines = [];
    const pending = runFlatpak(['install', 'x'], (s) => lines.push(s), 60000, undefined, { idleMs: 1000, spawn: () => child });
    t.mock.timers.tick(900);
    child.stdout.emit('data', 'Installing… ██   40%\n');
    t.mock.timers.tick(900); // 1.8 s since the start, but only 0.9 s since the last line
    assert.equal(child.killed, null);
    t.mock.timers.tick(200);
    const res = await pending;
    assert.equal(child.killed, 'SIGKILL');
    assert.equal(res.stalled, true);
    assert.equal(res.timedOut, undefined);
    assert.equal(res.code, -1);
    assert.deepEqual(lines, ['Installing… ██   40%\n']);
});

test('runFlatpak — the output is kept as its tail (a long -y install prints a progress line several times a second)', async () => {
    const child = fakeChild();
    const pending = runFlatpak(['install', 'x'], null, 60000, undefined, { spawn: () => child });
    for (let i = 0; i < 2000; i++) child.stdout.emit('data', `Installing 1/2… ${'█'.repeat(20)} ${i % 100}%  1.2 MB/s\n`);
    child.stderr.emit('data', 'error: Failed to install app/a.b.C/x86_64/stable: boom\n');
    child.emit('close', 1);
    const res = await pending;
    assert.ok(res.out.length <= 64 * 1024, `${res.out.length}`);
    assert.match(res.out, /boom$/);
    assert.equal(res.code, 1);
});
