'use strict';

// lib/proc/proc-table.js — the one walk of /proc (the force close's process tree, the running detection's process list).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('../helpers/fs.js');
const { listProcesses } = require('../../lib/proc/proc-table.js');

test('listProcesses — numeric entries with a readable stat only; the owner filter; /proc unreadable → null', () => {
    const root = tmpDir('gl-proc-table-');
    const proc = (name, stat) => {
        fs.mkdirSync(path.join(root, name));
        if (stat) fs.writeFileSync(path.join(root, name, 'stat'), stat);
    };
    proc('10', '10 (bash) S 1 10 10');
    proc('11', '11 (Web Content) Z 10 10 10');
    proc('self', '11 (game) S 10 10 10');
    proc('12'); // exited between the readdir and the read
    const sorted = (list) => list.sort((a, b) => a.pid - b.pid);
    assert.deepEqual(sorted(listProcesses({ procRoot: root })), [
        { pid: 10, comm: 'bash', state: 'S', ppid: 1 }, { pid: 11, comm: 'Web Content', state: 'Z', ppid: 10 },
    ]);
    assert.equal(listProcesses({ procRoot: root, uid: process.getuid() }).length, 2, 'the temp dirs are ours');
    assert.deepEqual(listProcesses({ procRoot: root, uid: 2147483000 }), []);
    assert.equal(listProcesses({ procRoot: path.join(root, 'missing') }), null);
});

test('listProcesses — on the real /proc it finds this process', () => {
    const me = listProcesses().find((p) => p.pid === process.pid);
    assert.equal(me.comm, fs.readFileSync('/proc/self/comm', 'utf8').trim());
});
