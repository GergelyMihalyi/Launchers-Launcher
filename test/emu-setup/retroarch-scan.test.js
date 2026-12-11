'use strict';

// lib/emu-setup/retroarch-scan.js — which game-folder systems RetroArch scans, and the scan itself (RetroArch's `--scan`, one run at a time).

const test = require('node:test');
const assert = require('node:assert/strict');
const { retroarchScanTargets, createRetroarchScanner } = require('../../lib/emu-setup/retroarch-scan.js');

test('retroarchScanTargets — the RetroArch systems with something in them, not the ones of an added standalone emulator', () => {
    const root = '/g';
    const counts = { snes: 1, psx: 3, gba: 0, nes: 0 };
    assert.deepEqual(retroarchScanTargets(root, ['retroarch'], counts).map((t) => t.folder).sort(), ['psx', 'snes']);
    assert.deepEqual(retroarchScanTargets(root, ['retroarch', 'duckstation'], counts).map((t) => t.folder), ['snes']);
    assert.deepEqual(retroarchScanTargets(root, [], counts)[0], { folder: 'psx', dir: '/g/psx', system: 'Sony - PlayStation' });
    assert.deepEqual(retroarchScanTargets('', ['retroarch'], counts), []);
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
