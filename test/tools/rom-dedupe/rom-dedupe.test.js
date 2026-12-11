'use strict';

// tools/rom-dedupe/rom-dedupe.js — the command line: options, the quarantine-folder guard, and a whole report → move → restore run on a
// fake RetroArch folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../../helpers/fs.js');
const { buildFakeZip } = require('../../helpers/fixtures.js');
const { parseArgs, quarantineProblem, main } = require('../../../tools/rom-dedupe/rom-dedupe.js');

test('parseArgs — repeatable lists, --flag=value, resolved folders, lower-case systems', () => {
    const o = parseArgs(['--system', 'Mega', '--system=NES', '--only', 'rel/dir', '--prefer=/a/b/', '--list', '--move', '/q']);
    assert.deepEqual(o.systems, ['mega', 'nes']);
    assert.deepEqual(o.only, [path.resolve('rel/dir')]);
    assert.deepEqual(o.prefer, ['/a/b']);
    assert.equal(o.list, true);
    assert.equal(o.move, '/q');
    assert.throws(() => parseArgs(['--nope']), /Unknown option/);
    assert.throws(() => parseArgs(['--move']), /needs a value/);
    assert.throws(() => parseArgs(['--move', '/q', '--restore', '/r']), /do not go together/);
});

test('quarantineProblem — not inside a ROM folder of the playlists nor the launcher\'s game folder', () => {
    assert.match(quarantineProblem('/mnt/roms/snes/dups', ['/mnt/roms/snes'], ''), /inside a ROM folder/);
    assert.match(quarantineProblem('/games/_dups', ['/mnt/roms/snes'], '/games'), /game folder/);
    assert.equal(quarantineProblem('/mnt/roms/snes-dups', ['/mnt/roms/snes'], ''), null);
});

/** A RetroArch folder with a Game Gear playlist: a.zip + b.zip in two mirrored folders, c.zip only in one. */
function fakeSetup() {
    const dir = tmpDir('gl-rom-dedupe-');
    const ra = path.join(dir, 'retroarch');
    const roms = path.join(dir, 'roms');
    const entries = [];
    for (const [folder, names] of [['gg', ['a', 'b', 'c']], ['fds/gg', ['a', 'b']]]) {
        for (const n of names) {
            const data = Buffer.from(`rom ${n}`.repeat(50));
            const zip = path.join(roms, folder, `${n}.zip`);
            fs.mkdirSync(path.dirname(zip), { recursive: true });
            fs.writeFileSync(zip, buildFakeZip([{ name: `${n}.gg`, data, method: 8 }]));
            const crc = (require('zlib').crc32(data) >>> 0).toString(16).toUpperCase().padStart(8, '0');
            entries.push({ path: `${zip}#${n}.gg`, label: `${n} (USA)`, core_path: 'DETECT', core_name: 'DETECT', crc32: `${crc}|crc` });
        }
    }
    const playlist = path.join(ra, 'playlists', 'Sega - Game Gear.lpl');
    fs.mkdirSync(path.dirname(playlist), { recursive: true });
    const original = { version: '1.5', items: entries };
    fs.writeFileSync(playlist, JSON.stringify(original, null, 2));
    return { dir, ra, roms, playlist, original };
}

async function run(argv, deps = {}) {
    const out = [];
    const log = console.log;
    const err = console.error;
    console.log = (...a) => out.push(a.join(' '));
    console.error = (...a) => out.push(a.join(' '));
    try {
        const code = await main(argv, { retroarchRunning: async () => false, ...deps });
        return { code, text: out.join('\n') };
    } finally {
        console.log = log;
        console.error = err;
    }
}

test('main — the report alone moves nothing', async () => {
    const { ra, roms } = fakeSetup();
    const { code, text } = await run(['--retroarch', ra, '--list']);
    assert.equal(code, 0);
    assert.match(text, /1 playlist, 5 entries/);
    assert.match(text, /Sega - Game Gear\s+2 files/);
    assert.match(text, new RegExp(`keep  ${roms}/gg/a\\.zip   \\(its folder has more ROMs of its own\\)`));
    assert.match(text, /Nothing was moved/);
    assert.equal(fs.existsSync(path.join(roms, 'fds/gg/a.zip')), true);
});

test('main — --move quarantines the surplus copies and their entries; --restore puts both back', async () => {
    const { dir, ra, roms, playlist, original } = fakeSetup();
    const q = path.join(dir, 'quarantine');
    const moved = await run(['--retroarch', ra, '--move', q, '--yes']);
    assert.equal(moved.code, 0, moved.text);
    const [runName] = fs.readdirSync(q);
    const runDir = path.join(q, runName);
    for (const n of ['a', 'b']) {
        assert.equal(fs.existsSync(path.join(roms, 'fds/gg', `${n}.zip`)), false);
        assert.equal(fs.existsSync(path.join(runDir, roms, 'fds/gg', `${n}.zip`)), true);
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(playlist, 'utf8')).items.map((it) => it.path), original.items.slice(0, 3).map((it) => it.path));
    assert.ok(fs.existsSync(path.join(runDir, 'report.txt')));
    assert.ok(fs.existsSync(path.join(runDir, 'playlists-before', 'Sega - Game Gear.lpl')));
    assert.match(moved.text, /Undo: npm run rom-dedupe -- --restore/);

    const restored = await run(['--restore', runDir]);
    assert.equal(restored.code, 0, restored.text);
    assert.equal(fs.existsSync(path.join(roms, 'fds/gg/a.zip')), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(playlist, 'utf8')), original);
});

test('main — Ctrl+C during --move stops after the current file (exit 1, only its entries leave the playlist)', async (t) => {
    const { dir, ra, roms, playlist } = fakeSetup();
    const q = path.join(dir, 'quarantine');
    const rename = fs.renameSync;
    let moves = 0;
    t.mock.method(fs, 'renameSync', (from, to) => {
        if (String(to).startsWith(q) && ++moves === 1) process.kill(process.pid, 'SIGINT');
        return rename(from, to);
    });
    const res = await run(['--retroarch', ra, '--move', q, '--yes']);
    assert.equal(res.code, 1, res.text);
    assert.equal(moves, 1, 'one file moved, then it stopped');
    assert.match(res.text, /Moved 1 files/);
    const left = JSON.parse(fs.readFileSync(playlist, 'utf8')).items.map((it) => it.path);
    assert.equal(left.length, 4);
    assert.equal(left.filter((p) => p.startsWith(path.join(roms, 'fds/gg'))).length, 1);
});

test('main — refuses a quarantine folder inside a ROM folder, and while RetroArch runs', async () => {
    const { ra, roms } = fakeSetup();
    const inside = await run(['--retroarch', ra, '--move', path.join(roms, 'gg', 'dups'), '--yes']);
    assert.equal(inside.code, 1);
    assert.match(inside.text, /Pick another --move folder/);
    const running = await run(['--retroarch', ra, '--move', path.join(roms, '..', 'q'), '--yes'], { retroarchRunning: async () => true });
    assert.equal(running.code, 1);
    assert.match(running.text, /RetroArch is running/);
    assert.equal(fs.existsSync(path.join(roms, 'fds/gg/a.zip')), true);
});
