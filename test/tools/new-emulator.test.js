'use strict';

// tools/new-emulator/new-emulator.js (+ its templates, emulator-templates.js) — the skeleton generator. It builds the plan on a temporary copy of the REAL
// target files (so the anchors are tested on today's structure — if someone rewrites a target
// file, this test speaks up, instead of it surfacing when the next emulator is added).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { tmpDir } = require('../helpers/fs.js');
const gen = require('../../tools/new-emulator/new-emulator.js');

const root = path.join(__dirname, '..', '..');
const TARGETS = [
    'shared/launcher-registry.js', 'lib/scan/scan-sources.js', 'lib/games/game-loaders.js', 'renderer/i18n/i18n-hu.js', 'renderer/i18n/i18n-en.js',
];
const OPTS = { id: 'citron', name: 'Citron', flatpak: 'org.citron_emu.Citron', exts: ['.nsp', '.xci'] };

// Parses `rel` as what it is: a renderer/ or shared/ file is an ES module (node --check on stdin), the rest commonjs.
function assertParses(dir, rel) {
    const src = fs.readFileSync(path.join(dir, rel), 'utf8');
    if (rel.startsWith('renderer/') || rel.startsWith('shared/')) {
        assert.doesNotThrow(() => execFileSync(process.execPath, ['--input-type=module', '--check'], { input: src, stdio: 'pipe' }), rel);
    } else {
        assert.doesNotThrow(() => new vm.Script(src, { filename: rel }), rel);
    }
}

function copyRoot() {
    const dir = tmpDir();
    for (const f of TARGETS) {
        fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        fs.copyFileSync(path.join(root, f), path.join(dir, f));
    }
    fs.mkdirSync(path.join(dir, 'test', 'launchers'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'docs', 'dev', 'launchers'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'lib', 'launchers', 'emulator-sources'), { recursive: true });
    return dir;
}

test('parseArgs / validateArgs — extension without a dot too; bad id/name/appid/ext listed', () => {
    const o = gen.parseArgs(['citron', '--name', 'Citron', '--flatpak', 'org.citron_emu.Citron', '--ext', 'nsp, .XCI', '--dry-run']);
    assert.deepEqual(o, { ...OPTS, dryRun: true });
    assert.deepEqual(gen.validateArgs(o), []);
    assert.equal(gen.validateArgs({ id: 'Bad', name: '', flatpak: 'x', exts: [] }).length, 4);
});

test('planNewEmulator — every anchor is present in today\'s target files; the applied plan is syntactically valid', () => {
    const dir = copyRoot();
    const plan = gen.planNewEmulator(OPTS, dir);
    assert.equal(plan.ok, true, JSON.stringify(plan.errors));
    assert.deepEqual(plan.creates.map((c) => c.file), [
        'lib/launchers/citron-library.js', 'test/launchers/citron-library.test.js', 'docs/dev/launchers/citron.md',
        'lib/launchers/emulator-sources/citron-source.js',
    ]);
    assert.deepEqual(plan.edits.map((e) => e.file).sort(), [...TARGETS].sort());
    gen.applyPlan(plan, dir);
    const created = ['lib/launchers/citron-library.js', 'test/launchers/citron-library.test.js', 'lib/launchers/emulator-sources/citron-source.js'];
    for (const f of [...TARGETS.filter((t) => t.endsWith('.js')), ...created]) assertParses(dir, f);
    const reg = fs.readFileSync(path.join(dir, 'shared', 'launcher-registry.js'), 'utf8');
    assert.match(reg, /id: 'citron', name: 'Citron', chip: 'CITRON'/);
    assert.match(fs.readFileSync(path.join(dir, 'lib/games/game-loaders.js'), 'utf8'), /'citron', 'custom', 'melonds',/);
    assert.match(fs.readFileSync(path.join(dir, 'renderer/i18n/i18n-en.js'), 'utf8'), /'err\.citronMissingPath': 'Missing Citron ROM path',/);
});

// The generated tree must also RUN, not only parse: the descriptor is built (a stale helper name in a generated entry threw a
// ReferenceError at startup), the worker scan and the ROM visibility check get the same arguments, and the scan finds a game.
test('planNewEmulator — the generated emulator works on a copy of lib/: descriptor, worker scan, ROM visibility check', () => {
    const dir = tmpDir();
    for (const d of ['lib', 'shared', 'data', 'renderer/i18n']) fs.cpSync(path.join(root, d), path.join(dir, d), { recursive: true });
    fs.mkdirSync(path.join(dir, 'test', 'launchers'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'docs', 'dev', 'launchers'), { recursive: true });
    const plan = gen.planNewEmulator(OPTS, dir);
    assert.equal(plan.ok, true, JSON.stringify(plan.errors));
    gen.applyPlan(plan, dir);

    const scanCalls = [];
    const workerScans = new Proxy({}, {
        get: (_t, id) => Object.assign((...args) => { scanCalls.push({ id, args }); return Promise.resolve([]); }, { invalidate: () => {} }),
    });
    const { createEmulatorSources } = require(path.join(dir, 'lib/launchers/emulator-sources/emulator-sources.js'));
    const sources = createEmulatorSources({ workerScans, config: { get: (_k, fallback) => fallback }, activeRpcs3ConfigRoot: () => dir });
    const citron = sources.citron;
    assert.ok(citron, 'no descriptor entry');
    assert.equal(citron.label, 'Citron');
    assert.equal(citron.loader.async, true);
    citron.loader.load();
    assert.deepEqual(scanCalls.map((c) => c.id), ['citron']);
    assert.deepEqual(scanCalls[0].args, citron.romDirArgs(), 'the scan and the ROM visibility check read the same folders');

    const configRoot = tmpDir();
    const gameFolder = tmpDir();
    fs.writeFileSync(path.join(gameFolder, 'Some_Game.nsp'), 'x');
    const { SCAN_SOURCES } = require(path.join(dir, 'lib/scan/scan-sources.js'));
    assert.deepEqual(SCAN_SOURCES.citron(configRoot, [gameFolder]).map((g) => g.name), ['Some Game']);
    const { readRomDirs } = require(path.join(dir, 'lib/launchers/rom-access.js'));
    assert.deepEqual(readRomDirs('citron', [configRoot, [gameFolder]]).map((d) => d.dir), [gameFolder]);
});

test('planNewEmulator — the tables the generated emulator still misses are on the printed list (no test trips on the skeleton itself)', () => {
    const plan = gen.planNewEmulator(OPTS, copyRoot());
    const library = plan.creates.find((c) => c.file === 'lib/launchers/citron-library.js').content;
    // test/games/art-origin.test.js scans comments too: a call-shaped TODO would demand a CACHE_ORIGINS row before there is a folder
    assert.doesNotMatch(library, /createCoverStore\('citron'/);
    const steps = gen.manualSteps(OPTS).join('\n');
    for (const table of ['VULKAN_TARGETS', 'CACHE_ORIGINS', 'SAVE_SOURCE_DEFS', 'EMU_SYSTEMS']) assert.match(steps, new RegExp(table));
});

test('planNewEmulator — already existing id / missing anchor: does not write, gives an error', () => {
    const dir = copyRoot();
    assert.match(gen.planNewEmulator({ ...OPTS, id: 'pcsx2' }, dir).errors.join(), /such an id already exists/);
    const f = path.join(dir, 'lib/games/game-loaders.js');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace("'custom', 'melonds',", "'melonds', 'custom',"));
    const res = gen.planNewEmulator(OPTS, dir);
    assert.equal(res.ok, false);
    assert.match(res.errors.join(), /anchor not found \(lib\/games\/game-loaders\.js\)/);
    assert.equal(fs.existsSync(path.join(dir, 'lib/launchers/citron-library.js')), false);
});
