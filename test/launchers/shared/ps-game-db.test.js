'use strict';

// lib/launchers/shared/ps-game-db.js — the BYTE-IDENTICAL formats of PCSX2 and DuckStation:
// GameIndex.yaml/gamedb.yaml title lookup, the `[GameList]` INI section, `playtime.dat`. The sample
// texts come from both emulators' files seen on the machine.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    lookupGameName, lookupGameEntry, parseGameListDirs, parsePlaytime, normalizeSerial, gameDbOffsets, gameDbBlockAt, parseGameDbMetadata,
} = require('../../../lib/launchers/shared/ps-game-db.js');

test('parseGameListDirs — the RecursivePaths/Paths lines of [GameList] (PCSX2.ini AND DuckStation settings.ini)', () => {
    const pcsx2Ini = [
        '[Folders]', 'Bios = bios', '',
        '[GameList]',
        'RecursivePaths = /run/user/1000/doc/xyz/Ps2',
        'RecursivePaths = /home/user/PS2-ROMs',
        '', '',
        '[GameListTableView]', 'HeaderState = AAAA',
    ].join('\n');
    assert.deepEqual(parseGameListDirs(pcsx2Ini), ['/run/user/1000/doc/xyz/Ps2', '/home/user/PS2-ROMs']);

    const duckIni = [
        '[Main]', 'SettingsVersion = 3', '',
        '[GameList]',
        'RecursivePaths = /run/user/1000/doc/xyz/Sony - Playstation',
        'Paths = /home/user/PS1-ROMs',
        '',
        '[AutoUpdater]', 'LastVersion = abc',
    ].join('\n');
    assert.deepEqual(parseGameListDirs(duckIni), ['/run/user/1000/doc/xyz/Sony - Playstation', '/home/user/PS1-ROMs']);
});

test('parseGameListDirs — no [GameList] section -> empty list', () => {
    assert.deepEqual(parseGameListDirs('[Folders]\nBios = bios\n'), []);
    assert.deepEqual(parseGameListDirs(''), []);
});

test('lookupGameName — with the YAML schema regex (not a YAML parser), with nested keys too', () => {
    const yaml = [
        'SCUS-97472:',
        '  name: "Shadow of the Colossus"',
        '  region: "NTSC-U"',
        'SCES-01420:',
        '  name: "Crash Bandicoot 3 - Warped (Europe) (En,Fr,De,Es,It)"',
        '  compatibility:',
        '    rating: NoIssues',
        'SCUS-97473:',
        '  name: "World Tour Soccer 2006 [Demo]"',
    ].join('\n');
    assert.equal(lookupGameName(yaml, 'SCUS-97472'), 'Shadow of the Colossus');
    assert.equal(lookupGameName(yaml, 'SCES-01420'), 'Crash Bandicoot 3 - Warped (Europe) (En,Fr,De,Es,It)');
    assert.equal(lookupGameName(yaml, 'SCUS-97473'), 'World Tour Soccer 2006 [Demo]');
    assert.equal(lookupGameName(yaml, 'UNKNOWN-00000'), null);
    assert.equal(lookupGameName(yaml, null), null);
    assert.equal(lookupGameName('', 'SCUS-97472'), null);
});

test('lookupGameEntry — name + saveName read only inside the serial\'s own block (a nameless entry does not borrow the next one\'s)', () => {
    const yaml = [
        'SLUS-01017:',
        '  name: "Alundra 2 - A New Legend Begins"',
        '  saveName: "Alundra 2 - A New Legend Begins (USA)"',
        '  controllers:',
        '    - AnalogController',
        'SLUS-00553:',
        '  compatibility:',
        '    rating: NoIssues',
        'SLUS-00554:',
        '  name: "Next Entry"',
    ].join('\n');
    assert.deepEqual(lookupGameEntry(yaml, 'SLUS-01017'),
        { name: 'Alundra 2 - A New Legend Begins', saveName: 'Alundra 2 - A New Legend Begins (USA)' });
    assert.deepEqual(lookupGameEntry(yaml, 'SLUS-00553'), { name: null, saveName: null });
    assert.equal(lookupGameName(yaml, 'SLUS-00553'), null);
    assert.deepEqual(lookupGameEntry(yaml, 'SLUS-00554'), { name: 'Next Entry', saveName: null });
    assert.equal(lookupGameEntry(yaml, 'SLUS-11111'), null);
    assert.equal(lookupGameEntry('', 'SLUS-01017'), null);
});

// Shaped like DuckStation's gamedb.yaml entries (2026-12-06): `metadata` is the entry's last key, its `languages` a nested list.
const DUCK_GAMEDB = [
    '# DuckStation game database',
    'SLUS-00594:',
    '  name: "Metal Gear Solid (Disc 1)"',
    '  saveName: "Metal Gear Solid (USA) (Disc 1)"',
    '  settings:',
    '    cdromMaxReadSpeedupCycles: 100000 # Crash at 70k',
    '  metadata:',
    '    publisher: "Konami"',
    '    developer: "KCE Japan"',
    '    releaseDate: "1998-10-21"',
    '    genre: "Action / Adventure / Strategy / Shooter / Stealth"',
    '    languages:',
    '      - English',
    '    minPlayers: 1',
    '    maxPlayers: 1',
    'SLUS-90001:',
    '  name: "Crash Team Racing [Demo]"',
    '  metadata:',
    '    publisher: "Matrix Software \\\\Contrail"',
    '    genre: "Racing / ** DEMO **"',
    '    releaseDate: "Unknown"',
    '    maxPlayers: 4',
    '  traits:',
    '    - ForceInterpreter',
    'SLUS-00553:',
    '  name: "No Metadata"',
    'SLUS-00594:',
    '  name: "A duplicate key — the first one wins"',
].join('\n');

test('gameDbOffsets + gameDbBlockAt — the top-level keys in one pass (the first of a duplicate), each entry\'s own block', () => {
    const offsets = gameDbOffsets(DUCK_GAMEDB);
    assert.deepEqual([...offsets.keys()], ['SLUS-00594', 'SLUS-90001', 'SLUS-00553']);
    const block = gameDbBlockAt(DUCK_GAMEDB, offsets.get('SLUS-00594'));
    assert.match(block, /Metal Gear Solid \(Disc 1\)/);
    assert.doesNotMatch(block, /SLUS-90001|Crash Team/);
    assert.equal(gameDbBlockAt(DUCK_GAMEDB, offsets.get('SLUS-00553')).trim(), 'name: "No Metadata"');
    assert.equal(gameDbOffsets('').size, 0);
});

test('parseGameDbMetadata — developer (else publisher), genres without the DEMO marker, the year, max. players; none → {}', () => {
    const offsets = gameDbOffsets(DUCK_GAMEDB);
    const meta = (serial) => parseGameDbMetadata(gameDbBlockAt(DUCK_GAMEDB, offsets.get(serial)));
    assert.deepEqual(meta('SLUS-00594'), {
        developer: 'KCE Japan', genres: ['Action', 'Adventure', 'Strategy', 'Shooter'], year: 1998, players: 1,
    });
    // the escaped backslash unescaped, the sibling key after `metadata` cut off, an unparsable date skipped
    assert.deepEqual(meta('SLUS-90001'), { developer: 'Matrix Software \\Contrail', genres: ['Racing'], players: 4 });
    assert.deepEqual(meta('SLUS-00553'), {});
    assert.deepEqual(parseGameDbMetadata(''), {});
    assert.deepEqual(parseGameDbMetadata('  metadata:\n    maxPlayers: 99\n    releaseDate: "1850-01-01"'), {});
});

test('parsePlaytime — the space-padded line format seen on the machine (serial / s / unix s)', () => {
    const map = parsePlaytime('SCUS-97472                       263                  1789323676          ');
    assert.deepEqual(map.get('SCUS-97472'), { seconds: 263, lastPlayedAt: 1789323676000 });
    assert.equal(map.size, 1);
});

test('parsePlaytime — several lines, bad/incomplete lines skipped, does not throw', () => {
    const map = parsePlaytime(['SLUS-20409  120  1700000000', 'meaningless-line', 'SCES-99999  60', ''].join('\n'));
    assert.deepEqual(map.get('SLUS-20409'), { seconds: 120, lastPlayedAt: 1700000000000 });
    assert.equal(map.has('SCES-99999'), false);
    assert.equal(map.size, 1);
});

test('the launcher modules re-export the same functions', () => {
    for (const mod of ['pcsx2-library.js', 'duckstation-library.js']) {
        const lib = require(`../../../lib/launchers/${mod}`);
        assert.equal(lib.lookupGameName, lookupGameName, mod);
        if (mod === 'duckstation-library.js') assert.equal(lib.lookupGameEntry, lookupGameEntry, mod);
        assert.equal(lib.parseGameListDirs, parseGameListDirs, mod);
        assert.equal(lib.parsePlaytime, parsePlaytime, mod);
    }
});

test('normalizeSerial — the boot-file name parts → the canonical PS1 / PS2 serial', () => {
    assert.equal(normalizeSerial('scus', '974', '72'), 'SCUS-97472');
    assert.equal(normalizeSerial('SLUS', '004', '02'), 'SLUS-00402');
});
