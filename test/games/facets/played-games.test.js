'use strict';

// lib/games/facets/played-games.js — "ever played" from each launcher's own bookkeeping (Heroic, RetroArch, an emulator's nativePlay).
const test = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir, writeFile } = require('../../helpers/fs.js');
const {
    parseHeroicTimestamps, readHeroicPlayed, readRetroarchPlayedNames, nativePlayed,
} = require('../../../lib/games/facets/played-games.js');

test('parseHeroicTimestamps — a last-played date or a playtime marks the game; garbage → none', () => {
    const text = JSON.stringify({
        1310521702: { firstPlayed: '2026-05-18T16:17:25.406Z', lastPlayed: '2026-09-09T17:02:24.820Z', totalPlayed: 26 },
        1669367757: { firstPlayed: '', lastPlayed: '', totalPlayed: 4 },
        Fresh: { firstPlayed: '', lastPlayed: '', totalPlayed: 0 },
        Broken: null,
    });
    assert.deepEqual([...parseHeroicTimestamps(text)].sort(), ['1310521702', '1669367757']);
    assert.equal(parseHeroicTimestamps('nope').size, 0);
    assert.equal(parseHeroicTimestamps('[]').size, 0);
});

test('readHeroicPlayed — `<heroic>/store/timestamp.json`; missing → empty', async () => {
    const root = tmpDir('gl-played-heroic-');
    writeFile(root, 'store/timestamp.json', JSON.stringify({ Jaguar: { lastPlayed: '2026-01-01T00:00:00Z' } }));
    assert.deepEqual([...await readHeroicPlayed(root)], ['Jaguar']);
    assert.equal((await readHeroicPlayed('/no/such')).size, 0);
    assert.equal((await readHeroicPlayed('')).size, 0);
});

test('readRetroarchPlayedNames — runtime logs (aggregated + per core, the default folder) + the history\'s ROM names', async () => {
    const root = tmpDir('gl-played-ra-');
    writeFile(root, 'playlists/logs/Super Metroid (USA).lrtl', '{}');
    writeFile(root, 'playlists/logs/Mesen/Contra (USA).lrtl', '{}');
    writeFile(root, 'playlists/logs/Mesen/notes.txt', 'x');
    writeFile(root, 'playlists/builtin/content_history.lpl', JSON.stringify({
        items: [{ path: '/roms/snes/Zelda.sfc' }, { path: '/roms/nes/pack.zip#Tetris (World).nes' }, { nopath: 1 }],
    }));
    assert.deepEqual([...await readRetroarchPlayedNames(root)].sort(), ['Contra (USA)', 'Super Metroid (USA)', 'Tetris (World)', 'Zelda']);
    // `runtime_log_directory` in retroarch.cfg wins; a broken history adds nothing
    const other = tmpDir('gl-played-ra2-');
    writeFile(other, 'retroarch.cfg', `runtime_log_directory = "${other}/rt"\n`);
    writeFile(other, 'rt/Doom.lrtl', '{}');
    writeFile(other, 'playlists/builtin/content_history.lpl', '{broken');
    assert.deepEqual([...await readRetroarchPlayedNames(other)], ['Doom']);
    assert.equal((await readRetroarchPlayedNames('')).size, 0);
});

test('nativePlayed — a playtime or a last-played value; none / a throwing reader → false', async () => {
    assert.equal(await nativePlayed((r) => ({ playtimeMs: 60000, lastPlayedAt: null, row: r }), {}), true);
    assert.equal(await nativePlayed(async () => ({ playtimeMs: 0, lastPlayedAt: '2026-01-01' }), {}), true);
    assert.equal(await nativePlayed(() => ({ playtimeMs: 0, lastPlayedAt: null }), {}), false);
    assert.equal(await nativePlayed(() => null, {}), false);
    assert.equal(await nativePlayed(() => { throw new Error('x'); }, {}), false);
    assert.equal(await nativePlayed(undefined, {}), false);
});
