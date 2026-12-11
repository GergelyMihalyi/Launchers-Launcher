'use strict';

// lib/launcher-list/appimage-scan.js — a catalog program installed as an AppImage in the usual folders (~/Applications, ~/AppImages,
// ~/.local/bin): the file-name match, the scan, and how it joins the native candidates (`nativeCmdsOf`) of launcher-variants.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { useTempConfigHome, withTempHome, writeFile, mkdirp, tmpDir } = require('../helpers/fs.js');

const { reset } = useTempConfigHome('gl-xdg-');
const scan = require('../../lib/launcher-list/appimage-scan.js');
const launchersLib = require('../../lib/launcher-list/launcher-list.js');

const CEMU = { id: 'cemu', name: 'Cemu', cmd: 'flatpak', args: ['run', 'info.cemu.Cemu'], nativeCmd: ['cemu', 'Cemu'] };
const PCSX2 = { id: 'pcsx2', name: 'PCSX2', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2'], nativeCmd: ['pcsx2-qt', 'pcsx2'] };
const STEAM = { id: 'steam', name: 'Steam', cmd: 'flatpak', args: ['run', 'com.valvesoftware.Steam'], nativeCmd: 'steam' };
const RPCS3 = { id: 'rpcs3', name: 'RPCS3', cmd: 'flatpak', args: ['run', 'net.rpcs3.RPCS3'], nativeCmd: 'rpcs3' };
const DOLPHIN = { id: 'dolphin', name: 'Dolphin', cmd: 'flatpak', args: ['run', 'org.DolphinEmu.dolphin-emu'], nativeCmd: 'dolphin-emu' };
const PLEX = { id: 'plex', name: 'Plex HTPC', cmd: 'flatpak', args: ['run', 'tv.plex.PlexHTPC'], flatpakOnly: 'flatpak only' };

/** An executable (or not) fake AppImage under `dir`. */
function appImage(dir, name, { exec = true } = {}) {
    const full = writeFile(dir, name, '\x7fELF');
    fs.chmodSync(full, exec ? 0o755 : 0o644);
    return full;
}

test('isAppImageNameOf — the program name, then only version / build / platform words', () => {
    const yes = [
        [CEMU, 'Cemu.AppImage'], [CEMU, 'Cemu-2.6-x86_64.AppImage'], [CEMU, 'cemu.appimage'],
        [PCSX2, 'pcsx2-Qt.AppImage'], [PCSX2, 'pcsx2-v2.2.0-linux-appimage-x64-Qt.AppImage'],
        [RPCS3, 'rpcs3-v0.0.34-17196-c1e4a6ac_linux64.AppImage'],
        [DOLPHIN, 'dolphin-emu-2506-x86_64.AppImage'], // by the native command name
        [{ id: 'ryujinx', name: 'Ryujinx', nativeCmd: ['Ryujinx'] }, 'ryujinx-canary-1.3.110-x64.AppImage'],
        [{ id: 'prismlauncher', name: 'Prism Launcher', nativeCmd: 'prismlauncher' }, 'PrismLauncher-Linux-Qt6-x86_64.AppImage'],
        [{ id: 'prismlauncher', name: 'Prism Launcher', nativeCmd: 'prismlauncher' }, 'Prism-Launcher-9.1.AppImage'],
    ];
    for (const [e, f] of yes) assert.equal(scan.isAppImageNameOf(e, f), true, f);
    const no = [
        [STEAM, 'Steam-ROM-Manager-2.5.29.AppImage'], // another program: Steam ROM Manager (EmuDeck puts it into ~/Applications)
        [CEMU, 'Cemu-2.6-x86_64'], // not an AppImage
        [CEMU, 'xcemu-2.6.AppImage'],
        [CEMU, 'CemuHook-0.6.AppImage'],
        [PCSX2, 'pcsx2-helper.AppImage'],
        [CEMU, '.AppImage'],
    ];
    for (const [e, f] of no) assert.equal(scan.isAppImageNameOf(e, f), false, f);
});

test('matchAppImage — the highest version of several; isAppImageOf — an absolute path only', () => {
    const files = ['/a/Cemu-2.4-x86_64.AppImage', '/b/Cemu-2.10-x86_64.AppImage', '/a/Steam-ROM-Manager.AppImage'];
    assert.equal(scan.matchAppImage(CEMU, files), '/b/Cemu-2.10-x86_64.AppImage');
    assert.equal(scan.matchAppImage(STEAM, files), null);
    assert.equal(scan.matchAppImage(CEMU, []), null);
    assert.equal(scan.isAppImageOf(CEMU, '/gone/Cemu.AppImage'), true);
    assert.equal(scan.isAppImageOf(CEMU, 'Cemu.AppImage'), false);
    assert.equal(scan.isAppImageOf(CEMU, '/usr/bin/cemu'), false);
});

test('scanAppImageFiles — executable *.AppImage files directly in the folders (symlink followed), nothing else', () => {
    const dir = tmpDir('gl-appimg-');
    const ok = appImage(dir, 'Cemu.AppImage');
    appImage(dir, 'pcsx2-Qt.AppImage', { exec: false }); // downloaded, no u+x: the manual path makes it executable
    appImage(dir, '.hidden.AppImage');
    appImage(dir, 'tool.sh');
    appImage(dir, 'sub/rpcs3.AppImage'); // one level down: not scanned
    mkdirp(path.join(dir, 'RetroArch-Linux-x86_64.AppImage.home'));
    fs.symlinkSync(ok, path.join(dir, 'Link.AppImage'));
    fs.symlinkSync(path.join(dir, 'missing'), path.join(dir, 'Broken.AppImage'));
    const found = scan.scanAppImageFiles([dir, path.join(dir, 'nope')]).map((f) => path.basename(f)).sort();
    assert.deepEqual(found, ['Cemu.AppImage', 'Link.AppImage']);
});

test('findAppImage / nativeCmdsOf — the AppImage of the usual folders is the LAST native candidate; rescan picks up a new file', () => {
    reset();
    withTempHome((home) => {
        scan.rescanAppImages();
        assert.deepEqual(launchersLib.nativeCmdsOf(CEMU), ['cemu', 'Cemu']);
        const cemu = appImage(path.join(home, 'Applications'), 'Cemu-2.6-x86_64.AppImage');
        const pcsx2 = appImage(path.join(home, 'AppImages'), 'pcsx2-v2.2.0-linux-appimage-x64-Qt.AppImage');
        assert.deepEqual(launchersLib.nativeCmdsOf(CEMU), ['cemu', 'Cemu'], 'served from the scan made before');
        launchersLib.rescanAppImages();
        assert.deepEqual(launchersLib.nativeCmdsOf(CEMU), ['cemu', 'Cemu', cemu]);
        assert.deepEqual(launchersLib.nativeCmdsOf(PCSX2), ['pcsx2-qt', 'pcsx2', pcsx2]);
        assert.equal(scan.findAppImage(STEAM), null);
        // the manual path stays the FIRST one (and is not repeated)
        launchersLib.writeLauncherPath('cemu', '/opt/cemu/Cemu');
        assert.deepEqual(launchersLib.nativeCmdsOf(CEMU), ['/opt/cemu/Cemu', 'cemu', 'Cemu', cemu]);
        launchersLib.writeLauncherPath('cemu', cemu);
        assert.deepEqual(launchersLib.nativeCmdsOf(CEMU), [cemu, 'cemu', 'Cemu']);
        launchersLib.writeLauncherPath('cemu', null);
        // a flatpak-only entry stays single-variant even with a matching file
        appImage(path.join(home, '.local/bin'), 'Plex-HTPC-1.0.AppImage');
        launchersLib.rescanAppImages();
        assert.deepEqual(launchersLib.nativeCmdsOf(PLEX), []);
        assert.equal(launchersLib.isDualCatalogEntry(PLEX), false);
        // without an id (the folder search of the add-launcher wizard) nothing is scanned
        assert.deepEqual(launchersLib.nativeCmdsOf({ nativeCmd: CEMU.nativeCmd }), ['cemu', 'Cemu']);
    });
    scan.rescanAppImages();
    reset();
});

test('planVariantRepairs — a found AppImage replaced by a newer one: native → native to the new file; not a manual path, not while it exists', () => {
    reset();
    withTempHome((home) => {
        const apps = path.join(home, 'Applications');
        const old = appImage(apps, 'Cemu-2.4-x86_64.AppImage');
        const added = [{ id: 'cemu', cmd: old, args: [] }];
        const newer = appImage(apps, 'Cemu-2.6-x86_64.AppImage');
        launchersLib.rescanAppImages();
        assert.deepEqual(launchersLib.planVariantRepairs(added, [CEMU], { cemu: 'both' }, { nativeById: { cemu: newer } }), [],
            'the old file is still there');
        fs.rmSync(old);
        launchersLib.rescanAppImages();
        for (const inst of ['both', 'native']) {
            assert.deepEqual(launchersLib.planVariantRepairs(added, [CEMU], { cemu: inst }, { nativeById: { cemu: newer } }),
                [{ id: 'cemu', from: 'native', to: 'native', cmd: newer }], inst);
        }
        assert.deepEqual(launchersLib.planVariantRepairs(added, [CEMU], { cemu: 'both' },
            { nativeById: { cemu: newer }, manualPaths: { cemu: old } }), [], 'a manual path stays the user\'s choice');
    });
    scan.rescanAppImages();
    reset();
});

test('a found AppImage: native variant, the add-launcher gate takes it as native, and it stays native after the file is gone', () => {
    reset();
    withTempHome((home) => {
        const cemu = appImage(path.join(home, 'Applications'), 'Cemu.AppImage');
        launchersLib.rescanAppImages();
        assert.deepEqual(launchersLib.variantSpec(CEMU, 'native', cemu), { cmd: cemu, args: [] });
        assert.equal(launchersLib.launcherVariantOf({ cmd: cemu, args: [] }, CEMU), 'native');
        assert.equal(launchersLib.checkLauncherPayload({ id: 'cemu', name: 'Cemu', cmd: cemu, args: [] }, [CEMU]).kind, 'native');
        fs.rmSync(cemu);
        launchersLib.rescanAppImages();
        assert.deepEqual(launchersLib.nativeCmdsOf(CEMU), ['cemu', 'Cemu']);
        // still the native variant → the startup repair switches it to the installed flatpak
        assert.equal(launchersLib.launcherVariantOf({ cmd: cemu, args: [] }, CEMU), 'native');
        assert.deepEqual(launchersLib.planVariantRepairs([{ id: 'cemu', cmd: cemu, args: [] }], [CEMU], { cemu: 'flatpak' }),
            [{ id: 'cemu', from: 'native', to: 'flatpak' }]);
    });
    scan.rescanAppImages();
    reset();
});
