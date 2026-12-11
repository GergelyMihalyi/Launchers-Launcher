'use strict';

// lib/launchers/cemu-library.js — Cemu (Wii U) installed-game discovery.
// The `settings.xml`/`meta.xml` sample texts follow the shape of the content actually found on
// the machine (GamePaths list, mlc01/usr/title/<type>/<group> structure, multi-line
// `longname_en`). The TGA->PNG cover conversion itself: cemu-icon.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tmpDir, mkdirp } = require('../helpers/fs.js');
const { buildFakeTga } = require('../helpers/fixtures.js');
const {
    parseGamePaths, readGameDirs, mlcRoot, findMlcBaseGameDirs, parseMetaXml, cemuGameLabel,
    cemuGameId, findInstalledGames,
    cemuGameArgs,
} = require('../../lib/launchers/cemu-library.js');

function writeMeta(dir, { titleId, longnameEn, extraXml = '' } = {}) {
    mkdirp(path.join(dir, 'meta'));
    const lines = ['<?xml version="1.0" encoding="utf-8"?>', '<menu type="complex" access="777">'];
    if (titleId) lines.push(`  <title_id type="hexBinary" length="8">${titleId}</title_id>`);
    if (longnameEn !== undefined) lines.push(`  <longname_en type="string" length="512">${longnameEn}</longname_en>`);
    lines.push(extraXml, '</menu>');
    fs.writeFileSync(path.join(dir, 'meta', 'meta.xml'), lines.join('\n'));
}

// --- settings.xml parse ---

test('parseGamePaths — the entries of the <GamePaths><Entry>...</Entry></GamePaths> block', () => {
    const xml = '<content><GamePaths><Entry>/a/b</Entry><Entry>/c/d</Entry></GamePaths><Other/></content>';
    assert.deepEqual(parseGamePaths(xml), ['/a/b', '/c/d']);
});

test('parseGamePaths — missing block / empty <GamePaths/> -> empty list', () => {
    assert.deepEqual(parseGamePaths('<content></content>'), []);
    assert.deepEqual(parseGamePaths('<content><GamePaths/></content>'), []);
});

test('readGameDirs — the game folder\'s system folders (extraDirs) join the list, also without settings.xml; missing ones dropped', () => {
    const sysDir = tmpDir('gl-cemu-sys-');
    assert.deepEqual(readGameDirs(tmpDir('gl-cemu-cfg-'), [sysDir, '/does/not/exist', sysDir]), [sysDir]);
});

test('readGameDirs — only the folders that actually exist, an empty list if settings.xml is missing', () => {
    const configRoot = tmpDir('gl-cemu-cfg-');
    assert.deepEqual(readGameDirs(configRoot), []);

    const gamesDir = tmpDir('gl-cemu-games-');
    fs.writeFileSync(path.join(configRoot, 'settings.xml'),
        `<content><GamePaths><Entry>${gamesDir}</Entry><Entry>/does/not/exist/anywhere</Entry></GamePaths></content>`);
    assert.deepEqual(readGameDirs(configRoot), [gamesDir]);
});

test('mlcRoot — <mlc_path> override, if empty the dataRoot/mlc01 default', () => {
    const configRoot = tmpDir('gl-cemu-cfg-');
    const dataRoot = tmpDir('gl-cemu-data-');
    fs.writeFileSync(path.join(configRoot, 'settings.xml'), '<content><mlc_path></mlc_path></content>');
    assert.equal(mlcRoot(configRoot, dataRoot), path.join(dataRoot, 'mlc01'));

    fs.writeFileSync(path.join(configRoot, 'settings.xml'), '<content><mlc_path>/egyeni/mlc</mlc_path></content>');
    assert.equal(mlcRoot(configRoot, dataRoot), '/egyeni/mlc');
});

test('findMlcBaseGameDirs — ONLY subgroups of type 00050000 (base game), 0005000e (update) is skipped', () => {
    const mlc = tmpDir('gl-cemu-mlc-');
    const baseDir = path.join(mlc, 'usr', 'title', '00050000', '10143600');
    writeMeta(baseDir, { titleId: '0005000010143600', longnameEn: 'Base Game' });
    const updateDir = path.join(mlc, 'usr', 'title', '0005000e', '10101e00');
    writeMeta(updateDir, { titleId: '0005000010101e00', longnameEn: 'Update Package' });
    // A group folder without meta.xml (partial/interrupted install) -> skipped.
    mkdirp(path.join(mlc, 'usr', 'title', '00050000', 'deadbeef'));

    assert.deepEqual(findMlcBaseGameDirs(mlc), [baseDir]);
});

test('findMlcBaseGameDirs — missing mlc -> empty list, does not throw', () => {
    assert.deepEqual(findMlcBaseGameDirs('/does/not/exist/anywhere'), []);
});

// --- meta.xml parse ---

test('parseMetaXml — title_id + longname_en, a multi-line title joined into one line', () => {
    const xml = [
        '<menu>',
        '  <title_id type="hexBinary" length="8">0005000010143600</title_id>',
        '  <longname_en type="string" length="512">THE LEGEND OF ZELDA',
        'The Wind Waker HD</longname_en>',
        '</menu>',
    ].join('\n');
    assert.deepEqual(parseMetaXml(xml), { titleId: '0005000010143600', name: 'THE LEGEND OF ZELDA The Wind Waker HD', productId: null });
});

test('parseMetaXml — if longname_en is missing falls back to the next non-empty localization', () => {
    const xml = [
        '<menu>',
        '  <title_id type="hexBinary" length="8">0005000010101E00</title_id>',
        '  <longname_en type="string" length="512"></longname_en>',
        '  <longname_fr type="string" length="512">New SUPER MARIO BROS. U</longname_fr>',
        '</menu>',
    ].join('\n');
    assert.deepEqual(parseMetaXml(xml), { titleId: '0005000010101e00', name: 'New SUPER MARIO BROS. U', productId: null });
});

test('parseMetaXml — product_code + company_code → the GameTDB id (ARPP01)', () => {
    const xml = [
        '<menu>',
        '  <title_id type="hexBinary" length="8">0005000010101E00</title_id>',
        '  <product_code type="string" length="32">WUP-U-ARPP</product_code>',
        '  <company_code type="string" length="8">0001</company_code>',
        '  <longname_en type="string" length="512">New SUPER MARIO BROS. U</longname_en>',
        '</menu>',
    ].join('\n');
    assert.equal(parseMetaXml(xml).productId, 'ARPP01');
    // Without the company code there is no id (a half id would match the wrong game).
    assert.equal(parseMetaXml(xml.replace(/<company_code[^\n]*/, '')).productId, null);
});

test('parseMetaXml — for empty/bad text { titleId: null, name: null, productId: null }, never throws', () => {
    assert.deepEqual(parseMetaXml(''), { titleId: null, name: null, productId: null });
    assert.deepEqual(parseMetaXml('not xml'), { titleId: null, name: null, productId: null });
});

test('cemuGameLabel — underscore/dot -> space cleanup', () => {
    assert.equal(cemuGameLabel('Some_Game.Folder'), 'Some Game Folder');
    assert.equal(cemuGameLabel(''), '');
});

test('cemuGameId — the titleId if present, otherwise a stable path-hash substitute', () => {
    assert.equal(cemuGameId('0005000010143600', '/x/y'), '0005000010143600');
    const id = cemuGameId(null, '/x/y');
    assert.match(id, /^p:[0-9a-f]{16}$/);
    assert.equal(cemuGameId(null, '/x/y'), id); // deterministic
});

// --- findInstalledGames: GamePaths-scan + mlc01, dedup ---

test('findInstalledGames — walks the GamePaths folders (meta/meta.xml marker), appends the mlc01 base games too, dedup on titleId (GamePaths wins)', () => {
    const configRoot = tmpDir('gl-cemu-cfg-');
    const dataRoot = tmpDir('gl-cemu-data-');
    const gamesRoot = tmpDir('gl-cemu-games-');
    fs.writeFileSync(path.join(configRoot, 'settings.xml'),
        `<content><GamePaths><Entry>${gamesRoot}</Entry></GamePaths></content>`);

    // 1. External dump under GamePaths.
    const marioDir = path.join(gamesRoot, 'New Super Mario Bros U [ARPP01]');
    writeMeta(marioDir, { titleId: '0005000010101E00', longnameEn: 'New SUPER MARIO BROS. U' });
    fs.writeFileSync(path.join(marioDir, 'meta', 'iconTex.tga'), buildFakeTga(2, 2, SAMPLE_2X2));

    // 2. A SECOND external dump carrying the SAME title id as an mlc01
    //    install (to test dedup) — the GamePaths source should win.
    const zeldaExternalDir = path.join(gamesRoot, 'The Legend of Zelda - The Wind Waker HD [BCZP01]');
    writeMeta(zeldaExternalDir, { titleId: '0005000010143600', longnameEn: 'External Zelda Copy' });
    const zeldaMlcDir = path.join(dataRoot, 'mlc01', 'usr', 'title', '00050000', '10143600');
    writeMeta(zeldaMlcDir, { titleId: '0005000010143600', longnameEn: 'Mlc Zelda Copy' });

    // 3. A title installed ONLY in mlc01 (not anywhere in GamePaths — e.g. installed with a
    //    WUP installer).
    const onlyMlcDir = path.join(dataRoot, 'mlc01', 'usr', 'title', '00050000', 'aaaa0000');
    writeMeta(onlyMlcDir, { titleId: '00050000aaaa0000', longnameEn: 'Only Mlc Game' });

    // Non-Wii-U content (no meta/meta.xml) — skipped.
    mkdirp(path.join(gamesRoot, 'Random ROM Folder'));
    fs.writeFileSync(path.join(gamesRoot, 'Random ROM Folder', 'game.nsp'), 'x');

    const games = findInstalledGames(configRoot, dataRoot);
    const byName = Object.fromEntries(games.map((g) => [g.name, g]));

    assert.deepEqual(Object.keys(byName).sort(), [
        'External Zelda Copy', 'New SUPER MARIO BROS. U', 'Only Mlc Game',
    ].sort());
    assert.equal(byName['External Zelda Copy'].path, zeldaExternalDir); // GamePaths wins the dedup
    assert.equal(byName['New SUPER MARIO BROS. U'].titleId, '0005000010101e00');
    assert.equal(byName['Only Mlc Game'].path, onlyMlcDir);
    // Has meta/iconTex.tga -> a PNG converted into the cover cache (under the temp HOME); the others
    // have no icon -> null. (The fixture must write the TGA itself — otherwise the test could pass
    // only because the machine's REAL cover cache happened to have the same title id.)
    const cover = byName['New SUPER MARIO BROS. U'].cover;
    assert.ok(cover && fs.existsSync(cover));
    assert.ok(cover.startsWith(os.homedir()));
    assert.equal(byName['Only Mlc Game'].cover, null);
});

test('findInstalledGames — with empty/missing GamePaths + mlc an empty list, does not throw', () => {
    const configRoot = tmpDir('gl-cemu-cfg-');
    const dataRoot = tmpDir('gl-cemu-data-');
    assert.deepEqual(findInstalledGames(configRoot, dataRoot), []);
});

// 2x2 image, 4 clearly distinct colors (RGBA row-major, y=0 is the TOP of the image).
const SAMPLE_2X2 = Buffer.from([
    255, 0, 0, 255, 0, 255, 0, 255, // red, green
    0, 0, 255, 128, 255, 255, 0, 0, // half-transparent blue, fully transparent yellow
]);

// The launch argument list (the descriptor's `launch.args`, lib/launchers/emulator-sources/).
test('cemuGameArgs — flatpak run Cemu -f -g <gamePath>', () => {
    assert.deepEqual(cemuGameArgs('/mnt/Wiiu/Some Game'), [
        'run', 'info.cemu.Cemu', '-f', '-g', '/mnt/Wiiu/Some Game',
    ]);
});

// A symlinked game folder under GamePaths is found too, the trash is not.
test('findInstalledGames — a symlinked game folder (other drive) too, $RECYCLE.BIN is skipped', () => {
    const configRoot = tmpDir('gl-cemu-cfg-');
    const dataRoot = tmpDir('gl-cemu-data-');
    const gamesRoot = tmpDir('gl-cemu-games-');
    const otherDisk = tmpDir('gl-cemu-disk-');
    fs.writeFileSync(path.join(configRoot, 'settings.xml'),
        `<content><GamePaths><Entry>${gamesRoot}</Entry></GamePaths></content>`);
    writeMeta(path.join(otherDisk, 'Linked Game'), { titleId: '0005000010101E00', longnameEn: 'Linked Game' });
    fs.symlinkSync(path.join(otherDisk, 'Linked Game'), path.join(gamesRoot, 'Linked Game'));
    writeMeta(path.join(gamesRoot, '$RECYCLE.BIN', 'Deleted'), { titleId: '0005000010143600', longnameEn: 'Deleted' });
    const games = findInstalledGames(configRoot, dataRoot);
    assert.deepEqual(games.map((g) => g.name), ['Linked Game']);
});
