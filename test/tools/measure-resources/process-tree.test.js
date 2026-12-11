'use strict';

// tools/measure-resources/process-tree.js — finding the Electron main, labelling its helpers, leaving out launched programs, orphans.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    argValue, isElectronHelper, electronMainApp, appDirOf, processLabel, collectTree, findOrphanHelpers,
} = require('../../../tools/measure-resources/process-tree.js');

const BIN = '/home/u/launchers-launcher/node_modules/electron/dist/electron';
const proc = (pid, ppid, argv, comm = 'electron') => ({
    pid, ppid, comm, state: 'S', utime: 0, stime: 0, cutime: 0, cstime: 0, starttime: pid, argv,
});
/** The live launcher's tree as /proc shows it (2026-12-08): the GPU under the unsandboxed zygote, the renderer under the other one. */
function launcherTree() {
    return new Map([
        [1545, proc(1545, 1, ['/usr/lib/systemd/systemd', '--user'], 'systemd')],
        [100, proc(100, 1545, [BIN, '--ozone-platform=wayland', '/home/u/launchers-launcher'])],
        [101, proc(101, 100, [BIN, '--type=zygote', '--no-zygote-sandbox'])],
        [102, proc(102, 100, [BIN, '--type=zygote'])],
        [103, proc(103, 101, [BIN, '--type=gpu-process', '--gpu-recent-crash-count=0'])],
        [104, proc(104, 100, [BIN, '--type=utility', '--utility-sub-type=network.mojom.NetworkService'])],
        [105, proc(105, 100, [BIN, '--type=utility', '--utility-sub-type=audio.mojom.AudioService'])],
        [106, proc(106, 102, [BIN, '--type=renderer', '--lang=hu'])],
        // a launched game with its own child, and a momentary external command
        [200, proc(200, 100, ['/usr/bin/flatpak', 'run', 'org.libretro.RetroArch'], 'flatpak')],
        [201, proc(201, 200, ['bwrap', '--args', '40'], 'bwrap')],
        [202, proc(202, 201, ['retroarch'], 'retroarch')],
        [300, proc(300, 100, ['ps', '-eo', 'pid,comm'], 'ps')],
    ]);
}

test('argValue / isElectronHelper / processLabel — by --type= (+ the utility sub-type), crashpad by its binary', () => {
    assert.equal(argValue(['x', '--type=renderer'], 'type'), 'renderer');
    assert.equal(argValue(['x'], 'type'), null);
    assert.equal(isElectronHelper([BIN, '--type=gpu-process']), true);
    assert.equal(isElectronHelper(['/x/node_modules/electron/dist/chrome_crashpad_handler', '--monitor-self']), true);
    assert.equal(isElectronHelper([BIN, '.']), false);
    assert.equal(isElectronHelper(['/usr/bin/flatpak', 'run', 'x']), false);
    assert.equal(processLabel([BIN, '.']), 'main');
    assert.equal(processLabel([BIN, '--type=utility', '--utility-sub-type=network.mojom.NetworkService']), 'utility network');
    assert.equal(processLabel([BIN, '--type=utility']), 'utility ?');
    assert.equal(processLabel([BIN, '--type=zygote', '--no-zygote-sandbox']), 'zygote');
    assert.equal(processLabel(['/x/chrome_crashpad_handler']), 'crashpad');
});

test('electronMainApp / appDirOf — an npm Electron without --type=, its first non-option argument is the app', () => {
    assert.deepEqual(electronMainApp([BIN, '--ozone-platform=wayland', '/home/u/launchers-launcher', '--remote-debugging-port=9222']),
        { electron: BIN, appArg: '/home/u/launchers-launcher' });
    assert.deepEqual(electronMainApp([BIN, '--headless']), { electron: BIN, appArg: null });
    assert.equal(electronMainApp([BIN, '--type=renderer']), null);
    assert.equal(electronMainApp(['/usr/share/code/code', '.']), null, 'not an npm-installed Electron');
    assert.equal(appDirOf('.', '/home/u/launchers-launcher'), '/home/u/launchers-launcher');
    assert.equal(appDirOf('bootstrap.js', '/home/u/ll'), '/home/u/ll');
    assert.equal(appDirOf('/opt/ll/', '/'), '/opt/ll');
});

test('collectTree — main + every helper under it (zygote children too); a non-helper child is excluded with its subtree', () => {
    const { included, excluded } = collectTree(launcherTree(), 100);
    assert.deepEqual(included.map((p) => p.pid), [100, 101, 102, 104, 105, 103, 106]);
    assert.deepEqual(included.map((p) => processLabel(p.argv)),
        ['main', 'zygote', 'zygote', 'utility network', 'utility audio', 'gpu-process', 'renderer']);
    assert.deepEqual(excluded, [
        { pid: 200, comm: 'flatpak', cmd: 'flatpak', descendants: 2 },
        { pid: 300, comm: 'ps', cmd: 'ps', descendants: 0 },
    ]);
    assert.deepEqual(collectTree(launcherTree(), 999), { included: [], excluded: [] });
});

test('findOrphanHelpers — helpers with no Electron main above them; a live tree has none', () => {
    const procs = launcherTree();
    assert.deepEqual(findOrphanHelpers(procs), []);
    // the main was killed: systemd --user adopted its direct children, the zygotes' children stay under the zygotes
    procs.delete(100);
    for (const pid of [101, 102, 104, 105, 200, 300]) procs.get(pid).ppid = 1545;
    assert.deepEqual(findOrphanHelpers(procs), [
        { pid: 101, ppid: 1545, label: 'zygote', parent: 'systemd' },
        { pid: 102, ppid: 1545, label: 'zygote', parent: 'systemd' },
        { pid: 103, ppid: 101, label: 'gpu-process', parent: 'electron' },
        { pid: 104, ppid: 1545, label: 'utility network', parent: 'systemd' },
        { pid: 105, ppid: 1545, label: 'utility audio', parent: 'systemd' },
        { pid: 106, ppid: 102, label: 'renderer', parent: 'electron' },
    ]);
});

test('findOrphanHelpers — another Electron app (not npm-installed) is not ours to report; a parent loop does not hang', () => {
    const procs = new Map([
        [10, proc(10, 1, ['/usr/share/code/code', '--type=renderer'])],
        [11, proc(11, 12, [BIN, '--type=renderer'])],
        [12, proc(12, 11, [BIN, '--type=zygote'])],
    ]);
    assert.deepEqual(findOrphanHelpers(procs).map((o) => o.pid), [11, 12]);
});
