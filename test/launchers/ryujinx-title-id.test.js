'use strict';

// lib/launchers/ryujinx-title-id.js — a Switch ROM's title ID without decryption. The NFO lines and the NSP file tables follow the
// files actually found in the machine's "Switch Games" folder (2026-12-06).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, mkdirp } = require('../helpers/fs.js');
const { buildFakePfs0 } = require('../helpers/fixtures.js');
const {
    extractTitleIdFromName, findSidecarInfo, parsePfs0FileTable, titleIdFromCnmtXml, readNspTitleId, titleTokens, matchKnownTitle,
    findRomTitleId,
} = require('../../lib/launchers/ryujinx-title-id.js');

const cnmtXml = (type, id) => `<?xml version="1.0" encoding="utf-8"?>
<ContentMeta>
  <Type>${type}</Type>
  <Id>0x${id}</Id>
  <Version>0</Version>
  <Content>
    <Type>Program</Type>
    <Id>236f1216a0506e48a401a0fed59ce3c3</Id>
  </Content>
</ContentMeta>`;

test('extractTitleIdFromName — 16 hex digit [...] pattern, null if unknown', () => {
    assert.equal(
        extractTitleIdFromName('The Legend of Zelda Tears of the Kingdom [0100f2c0115b6000][v0].xci'),
        '0100F2C0115B6000',
    );
    assert.equal(extractTitleIdFromName('v-metroid_dread.xci'), null);
});

test('findSidecarInfo — reads the "Title :" + "Title ID :" lines of the scene NFO (plain AND dot-padded formatting)', () => {
    const dir = tmpDir('gl-ry-nfo-');
    fs.writeFileSync(path.join(dir, 'v-metroid_dread.nfo'), [
        '  |       Title : Metroid Dread                                             |',
        '  |       Genre : Action / Adventure          Title ID : 010093801237C000   |',
    ].join('\n'));
    assert.deepEqual(findSidecarInfo(dir), { titleId: '010093801237C000', title: 'Metroid Dread' });
});

test('findSidecarInfo — every title ID label seen on the machine (dot-padded, "Title.ID", German "Titel ID", boxed "Game ID")', () => {
    const cases = [
        ['n-tlozeow.nfo', 'Title ID..............: 01008CF01BAAC000\n', '01008CF01BAAC000'],
        ['v-cptttt.nfo', '                                 Title.ID......: 01009BF0072D4000\n', '01009BF0072D4000'],
        ['lfc-aqmxa.nfo', '                     Titel ID.......: 010015100B514000 [v0]\n', '010015100B514000'],
        ['bbb-h-aexyap.nfo', Buffer.from('\xdb\xdb\xdb      \xa6 Game ID .........  \xa6  ......  \xa6   01008E20047DC000        \xa6\n', 'latin1'),
            '01008E20047DC000'],
    ];
    for (const [name, text, id] of cases) {
        const dir = tmpDir('gl-ry-nfo-');
        fs.writeFileSync(path.join(dir, name), text);
        assert.equal(findSidecarInfo(dir).titleId, id, name);
    }
});

test('findSidecarInfo — a 16-hex value not starting with 01 (a hash / CRC column) is no title ID', () => {
    const dir = tmpDir('gl-ry-nfo-');
    fs.writeFileSync(path.join(dir, 'x.nfo'), 'Game ID ...: A1B2C3D4E5F60718\n');
    assert.deepEqual(findSidecarInfo(dir), { titleId: null, title: null });
});

test('findSidecarInfo — `stem` reads only the NFO named like the ROM', () => {
    const dir = tmpDir('gl-ry-nfo-');
    fs.writeFileSync(path.join(dir, 'other-game.nfo'), 'Title ID : 0100AAAAAAAAA000\n');
    assert.equal(findSidecarInfo(dir, 'bbb-h-aexyap').titleId, null);
    fs.writeFileSync(path.join(dir, 'BBB-H-AEXYAP.nfo'), 'Game ID : 01008E20047DC000\n');
    assert.equal(findSidecarInfo(dir, 'bbb-h-aexyap').titleId, '01008E20047DC000');
});

test('findSidecarInfo — no .nfo/.txt or nothing in them -> { titleId: null, title: null }', () => {
    const dir = tmpDir('gl-ry-nfo-');
    assert.deepEqual(findSidecarInfo(dir), { titleId: null, title: null });
    fs.writeFileSync(path.join(dir, 'readme.nfo'), 'nothing useful in this file');
    assert.deepEqual(findSidecarInfo(dir), { titleId: null, title: null });
});

test('parsePfs0FileTable — names, offsets and the data start; not a PFS0 / cut short → null', () => {
    const buf = buildFakePfs0([{ name: 'a.tik', data: 'TICKET' }, { name: 'b.cnmt.xml', data: '<x/>' }]);
    const table = parsePfs0FileTable(buf);
    assert.deepEqual(table.files, [{ name: 'a.tik', offset: 0, size: 6 }, { name: 'b.cnmt.xml', offset: 6, size: 4 }]);
    assert.equal(buf.toString('utf8', table.dataStart + 6, table.dataStart + 10), '<x/>');
    assert.equal(parsePfs0FileTable(Buffer.from('HFS0' + '\0'.repeat(60), 'latin1')), null);
    assert.equal(parsePfs0FileTable(buf.subarray(0, 20)), null);
    assert.equal(parsePfs0FileTable(null), null);
});

test('titleIdFromCnmtXml — the Application\'s own Id; a Patch / AddOnContent, a non-application ID or garbage → null', () => {
    assert.equal(titleIdFromCnmtXml(cnmtXml('Application', '01009b90006dc000')), '01009B90006DC000');
    assert.equal(titleIdFromCnmtXml(cnmtXml('Patch', '01009b90006dc800')), null);
    assert.equal(titleIdFromCnmtXml(cnmtXml('Application', '01009b90006dc800')), null);
    assert.equal(titleIdFromCnmtXml('not xml'), null);
});

test('readNspTitleId — the ticket name (rights ID), else the .cnmt.xml; an update-only NSP, an XCI or a missing file → null', () => {
    const dir = tmpDir('gl-ry-nsp-');
    const write = (name, files) => {
        const p = path.join(dir, name);
        fs.writeFileSync(p, Buffer.concat([buildFakePfs0(files), Buffer.alloc(4096)])); // + "game data" that is never read
        return p;
    };
    // Mario Kart 8 Deluxe on the machine: ticket + cert + cnmt.xml + NCAs
    assert.equal(readNspTitleId(write('mk8.nsp', [
        { name: '01001520000220000000000000000000.tik', data: 'T' },
        { name: '01001520000220000000000000000000.cert', data: 'C' },
        { name: '3c9147af24b8e1ca6147c58257c6e980.cnmt.xml', data: cnmtXml('Application', '0100152000022000') },
        { name: '92a54af2e994cfd9837c014716e83411.nca', data: 'N' },
    ])), '0100152000022000');
    // a bundle: the base game's ticket wins over the update's
    assert.equal(readNspTitleId(write('bundle.nsp', [
        { name: '0100152000022800000000000000000a.tik', data: 'T' },
        { name: '01001520000220000000000000000000.tik', data: 'T' },
    ])), '0100152000022000');
    // Super Mario Maker 2 on the machine: no ticket, the cnmt.xml first
    assert.equal(readNspTitleId(write('smm2.nsp', [
        { name: 'd217fb35e29712c7e267dc64d864c111.cnmt.xml', data: cnmtXml('Application', '01009b90006dc000') },
        { name: '236f1216a0506e48a401a0fed59ce3c3.nca', data: 'N' },
    ])), '01009B90006DC000');
    assert.equal(readNspTitleId(write('upd.nsp', [
        { name: '01009B90006DC8000000000000000000.tik', data: 'T' },
        { name: 'x.cnmt.xml', data: cnmtXml('Patch', '01009b90006dc800') },
    ])), null);
    const xci = path.join(dir, 'game.xci');
    fs.writeFileSync(xci, Buffer.alloc(8192));
    assert.equal(readNspTitleId(xci), null);
    assert.equal(readNspTitleId(path.join(dir, 'missing.nsp')), null);
});

test('titleTokens — no accents, trademarks, apostrophes or punctuation; + and & spelled out', () => {
    assert.deepEqual(titleTokens('Mario + Rabbids® Sparks of Hope'), ['mario', 'plus', 'rabbids', 'sparks', 'of', 'hope']);
    assert.deepEqual(titleTokens("Luigi's Mansion 3"), ['luigis', 'mansion', '3']);
    assert.deepEqual(titleTokens('Pokémon™: Let’s Go'), ['pokemon', 'lets', 'go']);
});

test('matchKnownTitle — word-for-word equal after the file-name cleanup; one hit only, never a claimed ID, never a prefix', () => {
    const known = new Map([
        ['0100965017338000', 'Super Mario Party Jamboree'],
        ['01009B90006DC000', 'SUPER MARIO MAKER 2'],
        ['01007EF00011E000', 'The Legend of Zelda: Breath of the Wild'],
        ['0100ECD018EBE000', 'Paper Mario: The Thousand-Year Door'],
        ['01003A400C3DA800', 'Bayonetta'],
    ]);
    assert.equal(matchKnownTitle(['Super Mario Party Jamboree.xci', 'Super Mario Party Jamboree'], known), '0100965017338000');
    assert.equal(matchKnownTitle(['SUPER_MARIO_MAKER_2_NSP_NSW-CAF.nsp'], known), '01009B90006DC000');
    assert.equal(matchKnownTitle(['zeldabotw.nsp', 'The Legend of Zelda - Breath of the Wild'], known), '01007EF00011E000');
    assert.equal(matchKnownTitle(['Paper Mario The Thousand-Year Door [NSP]'], known), '0100ECD018EBE000');
    // a sequel whose own title is not in the list must not take the first game's ID
    assert.equal(matchKnownTitle(['Bayonetta_3_NSW-VENOM'], known), null);
    // already held by another ROM
    assert.equal(matchKnownTitle(['Super Mario Party Jamboree.xci'], known, new Set(['0100965017338000'])), null);
    // two titles reading the same (e.g. two regions) → no guess
    const twice = new Map([['0100000000010000', 'Super Mario Odyssey'], ['0100000000011000', 'SUPER MARIO ODYSSEY']]);
    assert.equal(matchKnownTitle(['Super Mario Odyssey.xci'], twice), null);
    assert.equal(matchKnownTitle(['x.xci'], new Map()), null);
});

test('findRomTitleId — the NFO of an extracted scene release one folder up (named like the ROM); never one in the scanned root', () => {
    const root = tmpDir('gl-ry-root-');
    const release = path.join(root, 'Snipperclips.Plus.Cut.it.Out.Together.PROPER.NSW-BigBlueBox');
    const inner = path.join(release, 'bbb-h-aexyap');
    mkdirp(inner);
    fs.writeFileSync(path.join(inner, 'bbb-h-aexyap.xci'), 'x');
    fs.writeFileSync(path.join(release, 'bbb-h-aexyap.nfo'), 'Game ID .........  :   01008E20047DC000\n');
    const found = findRomTitleId(path.join(inner, 'bbb-h-aexyap.xci'), [root]);
    assert.equal(found.titleId, '01008E20047DC000');
    assert.deepEqual(found.names, ['bbb-h-aexyap.xci', 'bbb-h-aexyap', 'Snipperclips.Plus.Cut.it.Out.Together.PROPER.NSW-BigBlueBox']);

    // a game folder right under the root: the root's NFOs belong to other games
    const mk8 = path.join(root, 'Mario Kart 8 Deluxe');
    mkdirp(mk8);
    fs.writeFileSync(path.join(mk8, 'mk8.xci'), 'x');
    fs.writeFileSync(path.join(root, 'mk8.nfo'), 'Title ID : 0100AAAAAAAAA000\n');
    assert.equal(findRomTitleId(path.join(mk8, 'mk8.xci'), [root]).titleId, null);
});

test('findRomTitleId — ROMs right in the scanned root: each takes only the NFO named like it (another game\'s NFO is not its own)', () => {
    const root = tmpDir('gl-ry-root-');
    fs.writeFileSync(path.join(root, 'MK8.xci'), 'x');
    fs.writeFileSync(path.join(root, 'MK8.nfo'), 'Title : Mario Kart 8 Deluxe\nTitle ID : 0100152000022000\n');
    fs.writeFileSync(path.join(root, 'Zelda.xci'), 'x');
    assert.equal(findRomTitleId(path.join(root, 'MK8.xci'), [root]).titleId, '0100152000022000');
    const zelda = findRomTitleId(path.join(root, 'Zelda.xci'), [root]);
    assert.deepEqual(zelda, { titleId: null, title: null, names: ['Zelda.xci'] });
});

test('findRomTitleId — an NSP without a name / NFO ID gets its own file table\'s; the NFO title is offered for the match', () => {
    const root = tmpDir('gl-ry-root-');
    const dir = path.join(root, 'Mario Kart 8 Deluxe');
    mkdirp(dir);
    const nsp = path.join(dir, 'mariokart8deluxe.nsp');
    fs.writeFileSync(nsp, buildFakePfs0([{ name: '01001520000220000000000000000000.tik', data: 'T' }]));
    assert.equal(findRomTitleId(nsp, [root]).titleId, '0100152000022000');

    const sceneDir = path.join(root, 'Some_Game_NSW-GRP');
    mkdirp(sceneDir);
    fs.writeFileSync(path.join(sceneDir, 'g.xci'), 'x');
    fs.writeFileSync(path.join(sceneDir, 'g.nfo'), '|   Title : Some Game: Deluxe   |\n');
    const found = findRomTitleId(path.join(sceneDir, 'g.xci'), [root]);
    assert.equal(found.titleId, null);
    assert.deepEqual(found.names, ['g.xci', 'Some_Game_NSW-GRP', 'Some Game: Deluxe']);
});
