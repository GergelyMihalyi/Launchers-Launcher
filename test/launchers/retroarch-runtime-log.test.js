'use strict';

// lib/launchers/retroarch-runtime-log.js — RetroArch's own per-ROM playtime (`.lrtl` runtime logs) for the details view.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const {
    parseRuntimeLog, runtimeLogDir, readRetroarchPlaytime, readLastPlayedSync,
} = require('../../lib/launchers/retroarch-runtime-log.js');

// As RetroArch 1.x wrote it on the machine (2026-12-06, `content_runtime_log = "true"`).
const lrtl = (runtime, lastPlayed) => JSON.stringify({
    version: '1.0', runtime, last_played: lastPlayed, play_count: '1', state_slot: '0',
}, null, 2);
const localMs = (y, mo, d, h, mi, s) => new Date(y, mo - 1, d, h, mi, s).getTime();
const ZIP_ROM = '/mnt/RETRO/megadrive/Brutal - Paws of Fury (USA).zip#Brutal - Paws of Fury (USA).md';

test('parseRuntimeLog: runtime H:MM:SS → ms, last_played as local time', () => {
    assert.deepEqual(parseRuntimeLog(lrtl('0:05:12', '2026-12-06 09:33:57')),
        { runtimeMs: 312000, lastPlayedAt: localMs(2026, 12, 6, 9, 33, 57) });
    // the hours are not two digits wide
    assert.equal(parseRuntimeLog(lrtl('123:00:01', '2026-01-01 00:00:00')).runtimeMs, (123 * 3600 + 1) * 1000);
});

test('parseRuntimeLog: broken / empty logs → null, one usable field is enough', () => {
    assert.equal(parseRuntimeLog('not json'), null);
    assert.equal(parseRuntimeLog('null'), null);
    assert.equal(parseRuntimeLog(lrtl('0:00:00', '')), null);
    assert.deepEqual(parseRuntimeLog(lrtl('garbage', '2026-02-21 18:15:41')),
        { runtimeMs: 0, lastPlayedAt: localMs(2026, 2, 21, 18, 15, 41) });
    assert.deepEqual(parseRuntimeLog(lrtl('0:00:13', 'yesterday')), { runtimeMs: 13000, lastPlayedAt: null });
});

test('runtimeLogDir: default → <playlist_directory>/logs; an own folder wins; ~ is the home', () => {
    const root = '/cfg/retroarch';
    assert.equal(runtimeLogDir(root, '', '/h'), path.join(root, 'playlists', 'logs'));
    assert.equal(runtimeLogDir(root, 'runtime_log_directory = "default"\n', '/h'), path.join(root, 'playlists', 'logs'));
    assert.equal(runtimeLogDir(root, 'playlist_directory = "~/pl"\nruntime_log_directory = "default"\n', '/h'), '/h/pl/logs');
    assert.equal(runtimeLogDir(root, 'runtime_log_directory = "/data/rt"\n', '/h'), '/data/rt');
});

test('readRetroarchPlaytime: a zipped ROM by its member name, under its core folder', async () => {
    const root = tmpDir();
    writeFile(root, 'playlists/logs/Genesis Plus GX/Brutal - Paws of Fury (USA).lrtl', lrtl('0:05:12', '2026-12-06 09:33:57'));
    writeFile(root, 'playlists/logs/Genesis Plus GX/Other Game (USA).lrtl', lrtl('9:00:00', '2026-12-06 10:00:00'));
    assert.deepEqual(await readRetroarchPlaytime(root, ZIP_ROM),
        { playtimeMs: 312000, lastPlayedAt: localMs(2026, 12, 6, 9, 33, 57), label: 'RetroArch' });
});

test('readRetroarchPlaytime: two cores are summed, the newest session is the last played', async () => {
    const root = tmpDir();
    writeFile(root, 'playlists/logs/Mesen/Bucky O\'Hare.lrtl', lrtl('0:02:27', '2026-12-06 09:16:12'));
    writeFile(root, 'playlists/logs/FCEUmm/Bucky O\'Hare.lrtl', lrtl('1:00:00', '2026-11-01 20:00:00'));
    const res = await readRetroarchPlaytime(root, '/mnt/RETRO/Nintendo - NES/Bucky O\'Hare.nes');
    assert.equal(res.playtimeMs, (3600 + 147) * 1000);
    assert.equal(res.lastPlayedAt, localMs(2026, 12, 6, 9, 16, 12));
});

test('readRetroarchPlaytime: the aggregated log alone, or the larger one beside the per-core logs (not added twice)', async () => {
    const only = tmpDir();
    writeFile(only, 'playlists/logs/Tekken 3 (USA).lrtl', lrtl('0:00:07', '2026-02-21 18:16:27'));
    assert.equal((await readRetroarchPlaytime(only, '/r/Tekken 3 (USA).cue')).playtimeMs, 7000);

    const both = tmpDir();
    writeFile(both, 'playlists/logs/Tekken 3 (USA).lrtl', lrtl('0:01:00', '2026-02-21 18:16:27'));
    writeFile(both, 'playlists/logs/Beetle PSX HW/Tekken 3 (USA).lrtl', lrtl('0:00:40', '2026-02-21 18:16:27'));
    writeFile(both, 'playlists/logs/SwanStation/Tekken 3 (USA).lrtl', lrtl('0:00:20', '2026-02-20 10:00:00'));
    assert.equal((await readRetroarchPlaytime(both, '/r/Tekken 3 (USA).cue')).playtimeMs, 60000);
});

test('readRetroarchPlaytime: follows runtime_log_directory of retroarch.cfg', async () => {
    const root = tmpDir();
    const logs = tmpDir();
    writeFile(root, 'retroarch.cfg', `runtime_log_directory = "${logs}"\n`);
    writeFile(root, 'playlists/logs/Mesen/Game (USA).lrtl', lrtl('5:00:00', '2026-01-01 00:00:00')); // the default folder: not used
    writeFile(logs, 'Mesen/Game (USA).lrtl', lrtl('0:00:30', '2026-01-02 00:00:00'));
    assert.equal((await readRetroarchPlaytime(root, '/r/Game (USA).nes')).playtimeMs, 30000);
});

test('readRetroarchPlaytime: no log / no folder / no path → null, never throws', async () => {
    const root = tmpDir();
    assert.equal(await readRetroarchPlaytime(root, '/r/Game (USA).nes'), null); // no logs folder
    writeFile(root, 'playlists/logs/Mesen/Other (USA).lrtl', lrtl('0:01:00', '2026-01-01 00:00:00'));
    writeFile(root, 'playlists/logs/Mesen/Broken (USA).lrtl', '{');
    assert.equal(await readRetroarchPlaytime(root, '/r/Game (USA).nes'), null);
    assert.equal(await readRetroarchPlaytime(root, '/r/Broken (USA).nes'), null);
    assert.equal(await readRetroarchPlaytime(root, undefined), null);
    assert.equal(await readRetroarchPlaytime('', '/r/Other (USA).nes'), null);
});

test('readLastPlayedSync: the newest last played per asked name, over the core folders + the aggregated log', () => {
    const root = tmpDir();
    writeFile(root, 'playlists/logs/Mesen/Bucky O\'Hare.lrtl', lrtl('0:02:27', '2026-12-06 09:16:12'));
    writeFile(root, 'playlists/logs/FCEUmm/Bucky O\'Hare.lrtl', lrtl('1:00:00', '2026-11-01 20:00:00'));
    writeFile(root, 'playlists/logs/Tekken 3 (USA).lrtl', lrtl('0:00:07', '2026-02-21 18:16:27'));
    writeFile(root, 'playlists/logs/Mesen/Not Asked.lrtl', lrtl('0:00:07', '2026-12-07 10:00:00'));
    writeFile(root, 'playlists/logs/Mesen/Broken.lrtl', '{');
    const map = readLastPlayedSync(root, ['Bucky O\'Hare', 'Tekken 3 (USA)', 'Broken', 'Missing', null]);
    assert.deepEqual([...map].sort(), [
        ['Bucky O\'Hare', localMs(2026, 12, 6, 9, 16, 12)],
        ['Tekken 3 (USA)', localMs(2026, 2, 21, 18, 16, 27)],
    ]);
});

test('readLastPlayedSync: follows runtime_log_directory; no folder / no names / no root → an empty map', () => {
    const root = tmpDir();
    const logs = tmpDir();
    writeFile(root, 'retroarch.cfg', `runtime_log_directory = "${logs}"\n`);
    writeFile(logs, 'Mesen/Game (USA).lrtl', lrtl('0:00:30', '2026-01-02 00:00:00'));
    assert.deepEqual([...readLastPlayedSync(root, ['Game (USA)'])], [['Game (USA)', localMs(2026, 1, 2, 0, 0, 0)]]);
    assert.equal(readLastPlayedSync(tmpDir(), ['Game (USA)']).size, 0);
    assert.equal(readLastPlayedSync(root, []).size, 0);
    assert.equal(readLastPlayedSync('', ['Game (USA)']).size, 0);
});
