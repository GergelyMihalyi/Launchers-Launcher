'use strict';

// lib/proc/proc-stat.js — one `/proc/<pid>/stat` line and whether a PID is still the same process.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('../helpers/fs.js');
const { parseProcStat, readProcStat, procStartTime, isSameProcess } = require('../../lib/proc/proc-stat.js');

// a real line's shape: 52 fields, starttime = field 22
const statLine = (pid, comm, state, ppid, starttime) =>
    `${pid} (${comm}) ${state} ${ppid} ${pid} ${pid} 0 -1 4194560 100 0 0 0 5 3 0 0 20 0 1 0 ${starttime} 1000 50 18446744073709551615`;

test('parseProcStat — the comm between the first ( and the LAST ), then state, ppid, the children\'s CPU ticks, starttime', () => {
    assert.deepEqual(parseProcStat(statLine(1234, 'Web Content', 'S', 1200, '987654')),
        { comm: 'Web Content', state: 'S', ppid: 1200, starttime: '987654', cutime: 0, cstime: 0 });
    const none = { starttime: null, cutime: null, cstime: null };
    assert.deepEqual(parseProcStat('55 (a) b) (c) R 7 55 55'), { comm: 'a) b) (c', state: 'R', ppid: 7, ...none });
    assert.deepEqual(parseProcStat('12 (a) b(c)) Z 1 2'), { comm: 'a) b(c)', state: 'Z', ppid: 1, ...none });
    assert.deepEqual(parseProcStat('9 (x) S'), { comm: 'x', state: 'S', ppid: null, ...none }, 'a cut line: no ppid');
    const cpu = parseProcStat('4242 (electron (x) y) S 1 4242 4242 0 -1 4194560 100 200 0 0 350 120 1234 566 20 0 30 0 5000 0 0');
    assert.deepEqual([cpu.cutime, cpu.cstime, cpu.starttime], [1234, 566, '5000']);
    assert.equal(parseProcStat('garbage'), null);
    assert.equal(parseProcStat(''), null);
});

test('procStartTime / isSameProcess — the same start time = the same process; gone, reused or a zombie → not', () => {
    const root = tmpDir('gl-proc-stat-');
    const proc = (pid, line) => {
        fs.mkdirSync(path.join(root, String(pid)), { recursive: true });
        fs.writeFileSync(path.join(root, String(pid), 'stat'), line);
    };
    proc(100, statLine(100, 'game', 'S', 1, '5000'));
    proc(200, statLine(200, 'game', 'Z', 1, '6000'));
    assert.equal(procStartTime(100, root), '5000');
    assert.equal(isSameProcess(100, '5000', root), true);
    assert.equal(isSameProcess(100, '4999', root), false, 'a reused PID has another start time');
    assert.equal(isSameProcess(200, '6000', root), false, 'a zombie is gone');
    assert.equal(isSameProcess(300, '5000', root), false, 'no such PID');
    assert.equal(isSameProcess(100, '', root), false);
    assert.equal(readProcStat(100, root).comm, 'game');
    assert.equal(readProcStat(200, root), null, 'a zombie reads as gone');
});

test('procStartTime — this very process on the real /proc', () => {
    assert.match(String(procStartTime(process.pid)), /^\d+$/);
    assert.equal(isSameProcess(process.pid, String(procStartTime(process.pid))), true);
});
