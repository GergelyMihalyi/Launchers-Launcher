'use strict';

// shared/game-key.js — the game key format of the main process and the renderer.

const test = require('node:test');
const assert = require('node:assert/strict');
const gk = require('../../shared/game-key.js');

test('gameKey / parseGameKey — `<source>-game-<id>` both ways; the id may hold dashes, the source not', () => {
    assert.equal(gk.gameKey('pcsx2', 'SLUS-20946'), 'pcsx2-game-SLUS-20946');
    assert.equal(gk.gameKey('steam', 620), 'steam-game-620');
    assert.deepEqual(gk.parseGameKey('pcsx2-game-SLUS-20946'), { source: 'pcsx2', id: 'SLUS-20946' });
    assert.deepEqual(gk.parseGameKey('custom-game-a-game-b'), { source: 'custom', id: 'a-game-b' });
    for (const k of ['retroarch-game', 'steam-game-', 'Steam-game-1', 'retroarch:snes:x', '', null, 42]) assert.equal(gk.parseGameKey(k), null, String(k));
});

test('steamAppIdOf — only a steam-game-<digits> key', () => {
    assert.equal(gk.steamAppIdOf('steam-game-620'), '620');
    for (const k of ['steam-game-', 'steam-game-x', 'heroic-game-620', 620, null]) assert.equal(gk.steamAppIdOf(k), null);
});

test('retroarch keys — the playlist row and the ROM path, both ways', () => {
    assert.equal(gk.retroarchEntryKey('snes', 'Super Game (USA)'), 'retroarch:snes:Super Game (USA)');
    assert.deepEqual(gk.parseRetroarchEntryKey('retroarch:snes:A: B'), { system: 'snes', label: 'A: B' });
    assert.equal(gk.parseRetroarchEntryKey('retroarch:snes'), null);
    assert.equal(gk.retroarchRomKey('/roms/a.sfc'), 'retroarch-rom:/roms/a.sfc');
    assert.equal(gk.retroarchRomPathOf('retroarch-rom:/roms/a.sfc'), '/roms/a.sfc');
    for (const k of ['retroarch-rom:', 'retroarch:snes:x', null]) assert.equal(gk.retroarchRomPathOf(k), null, String(k));
});

test('launcherIdOfAppId — a game launch, the shared RetroArch appId, a card launch', () => {
    assert.equal(gk.launcherIdOfAppId('pcsx2-game-SLUS-20946'), 'pcsx2');
    assert.equal(gk.launcherIdOfAppId(gk.RETROARCH_LAUNCH_APP_ID), 'retroarch');
    assert.equal(gk.launcherIdOfAppId('heroic'), 'heroic');
    assert.equal(gk.launcherIdOfAppId(''), null);
    assert.equal(gk.launcherIdOfAppId(undefined), null);
});
