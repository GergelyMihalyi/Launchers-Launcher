'use strict';

// lib/emu-setup/retroarch-scan.js — which game-folder systems RetroArch scans, and the scan itself (RetroArch's `--scan`, one run at a time).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { tmpDir, mkdirp, writeFile } = require('../helpers/fs.js');
const { retroarchScanTargets, createRetroarchScanner } = require('../../lib/emu-setup/retroarch-scan.js');

test('retroarchScanTargets — the RetroArch systems with something in them, not the ones of an added standalone emulator', () => {
    const root = tmpDir();
    writeFile(root, 'snes/a.sfc', 'x');
    writeFile(root, 'psx/b.chd', 'x');
    writeFile(root, 'gba/.hidden', 'x');
    mkdirp(path.join(root, 'nes'));
    assert.deepEqual(retroarchScanTargets(root, ['retroarch']).map((t) => t.folder).sort(), ['psx', 'snes']);
    assert.deepEqual(retroarchScanTargets(root, ['retroarch', 'duckstation']).map((t) => t.folder), ['snes']);
    assert.deepEqual(retroarchScanTargets(root, [])[0].system, 'Sony - PlayStation');
    assert.deepEqual(retroarchScanTargets('', ['retroarch']), []);
});

test('scan — the flatpak variant runs `flatpak run … --scan=<dir>` per folder, one run at a time; a failure is counted', async () => {
    const calls = [];
    let release;
    const gate = new Promise((r) => { release = r; });
    const exec = async (cmd, args) => {
        calls.push([cmd, ...args].join(' '));
        await gate;
        if (args.some((a) => a.endsWith('/bad'))) throw new Error('boom');
        return { stdout: '' };
    };
    const lines = [];
    const scanner = createRetroarchScanner({ log: (m) => lines.push(m), exec });
    const launcher = { id: 'retroarch', cmd: 'flatpak', args: ['run', 'org.libretro.RetroArch'] };
    const first = scanner.scan(launcher, [{ dir: '/g/snes', system: 'snes' }, { dir: '/g/bad', system: 'x' }]);
    assert.equal(scanner.isRunning(), true);
    assert.equal(scanner.scan(launcher, []), first, 'a second call gets the running one');
    release();
    assert.deepEqual(await first, { ok: false, scanned: 1, failed: 1 });
    assert.equal(scanner.isRunning(), false);
    assert.ok(calls[0].startsWith('flatpak run'));
    assert.ok(calls[0].endsWith('--scan=/g/snes'));
    assert.ok(lines.some((l) => /scan failed/.test(l)));
});
