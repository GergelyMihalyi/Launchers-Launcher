'use strict';

// lib/launchers/retroarch-recent.js — RetroArch's recently played list: the history's order, the runtime logs' real times.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const { historyTimes, findRecentlyPlayed } = require('../../lib/launchers/retroarch-recent.js');

const lrtl = (lastPlayed) => JSON.stringify({ version: '1.0', runtime: '0:01:00', last_played: lastPlayed, play_count: '1' });
const localMs = (y, mo, d, h, mi, s) => new Date(y, mo - 1, d, h, mi, s).getTime();
const ms = (times) => times.map((t) => t.ms);
const estimated = (times) => times.map((t) => t.estimated);

test('historyTimes — the logged times as they are; the top one at least the history file\'s mtime (a session still running)', () => {
    assert.deepEqual(ms(historyTimes([900, 500, 100], 400)), [900, 500, 100]);
    assert.deepEqual(ms(historyTimes([500, 300], 900)), [900, 300]);
    assert.deepEqual(estimated(historyTimes([500, 300], 900)), [false, false]);
});

test('historyTimes — RetroArch\'s order wins: a stale log is lifted just above the entry below it', () => {
    const times = historyTimes([1000, 50, 80], 0);
    assert.deepEqual(ms(times), [1000, 81, 80]);
    assert.deepEqual(estimated(times), [false, false, false]);
});

test('historyTimes — no log: 1 ms above the older entry; nothing known below → the very end, in order', () => {
    const mid = historyTimes([1000, null, 40], 0);
    assert.deepEqual(ms(mid), [1000, 41, 40]);
    assert.deepEqual(estimated(mid), [false, true, false]);
    // runtime logging off (RetroArch's default): only the top entry has a time — the file's mtime
    const none = historyTimes([null, null, null], 5000);
    assert.deepEqual(ms(none), [5000, 2, 1]);
    assert.deepEqual(estimated(none), [false, true, true]);
    assert.deepEqual(historyTimes([null], 0), [{ ms: 1, estimated: true }]);
    assert.deepEqual(historyTimes([], 5000), []);
});

test('findRecentlyPlayed — the history\'s entries with their runtime logs\' times (a zipped ROM by its member), the rest estimated', () => {
    const root = tmpDir();
    const hist = writeFile(root, 'playlists/builtin/content_history.lpl', JSON.stringify({ items: [
        { path: '/r/Home Alone.nes', label: 'Home Alone', db_name: 'Nintendo - Nintendo Entertainment System.lpl' },
        { path: '/r/College Slam.zip#College Slam.gen', label: 'College Slam', db_name: 'Sega - Mega Drive - Genesis.lpl' },
        { path: '/r/Tekken 3 (USA).cue', label: 'Tekken 3 (USA)', db_name: 'Sony - PlayStation.lpl' },
        { path: '/r/Unlogged.sfc', label: 'Unlogged', db_name: 'Nintendo - Super Nintendo Entertainment System.lpl' },
    ] }));
    const mtime = new Date(2026, 11, 8, 19, 25, 35);
    fs.utimesSync(hist, mtime, mtime);
    writeFile(root, 'playlists/logs/Mesen/Home Alone.lrtl', lrtl('2026-12-08 19:43:45'));
    writeFile(root, 'playlists/logs/Genesis Plus GX/College Slam.lrtl', lrtl('2026-12-08 19:25:17'));
    writeFile(root, 'playlists/logs/Beetle PSX HW/Tekken 3 (USA).lrtl', lrtl('2026-02-21 18:16:27'));

    const list = findRecentlyPlayed(root, 12);
    assert.deepEqual(list.map((e) => [e.name, Date.parse(e.lastLaunchedAt), e.timeEstimated]), [
        ['Home Alone', localMs(2026, 12, 8, 19, 43, 45), undefined],
        ['College Slam', localMs(2026, 12, 8, 19, 25, 17), undefined],
        ['Tekken 3 (USA)', localMs(2026, 2, 21, 18, 16, 27), undefined],
        ['Unlogged', 1, true],
    ]);
    assert.deepEqual(list[0].params, { system: 'Nintendo - Nintendo Entertainment System', path: '/r/Home Alone.nes' });
    assert.equal(findRecentlyPlayed(root, 1).length, 1);
    assert.deepEqual(findRecentlyPlayed(path.join(root, 'nothing'), 12), []);
});
