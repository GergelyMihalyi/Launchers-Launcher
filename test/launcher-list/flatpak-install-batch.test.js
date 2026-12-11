'use strict';

// lib/launcher-list/flatpak-install-batch.js — the bookkeeping of one install batch (pure). The flatpak runs around it:
// test/launcher-list/flatpak-installer.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createInstallBatch, createOverallProgress } = require('../../lib/launcher-list/flatpak-install-batch.js');

const ERR = { errorKey: 'err.installNetwork', error: 'no network', retry: true, stopBatch: true };

test('createInstallBatch — successes and failures in order, each told to onApp; the result carries the first failure', () => {
    const told = [];
    const batch = createInstallBatch(['a', 'b', 'c'], (appId, update) => told.push([appId, update]));
    batch.succeed('a');
    batch.fail('b', { ...ERR, params: { x: '1' } });
    batch.fail('c', { errorKey: 'err.other', error: 'other', retry: false, stopBatch: false });
    assert.deepEqual(told, [['a', { ok: true }], ['b', { ok: false }], ['c', { ok: false }]]);
    assert.deepEqual(batch.result(), {
        ok: false,
        installed: ['a'],
        failed: [
            { appId: 'b', errorKey: 'err.installNetwork', params: { x: '1' }, error: 'no network' },
            { appId: 'c', errorKey: 'err.other', error: 'other' },
        ],
        errorKey: 'err.installNetwork', params: { x: '1' }, error: 'no network',
    });
});

test('createInstallBatch — failRemaining fails only the apps not decided yet, in batch order', () => {
    const batch = createInstallBatch(['a', 'b', 'c', 'd'], () => {});
    batch.succeed('a');
    batch.fail('b', ERR);
    batch.failRemaining(ERR);
    assert.deepEqual(batch.result().failed.map((f) => f.appId), ['b', 'c', 'd']);
    assert.deepEqual(batch.result().installed, ['a']);
});

test('createInstallBatch — all installed: ok without an error; a throwing onApp does not break the bookkeeping', () => {
    const batch = createInstallBatch(['a'], () => { throw new Error('display'); });
    batch.tellApp('a', { pct: 50 });
    batch.succeed('a');
    assert.deepEqual(batch.result(), { ok: true, installed: ['a'], failed: [] });
});

test('createOverallProgress — the overall % of the batch, reported only when it rises', () => {
    const seen = [];
    const progress = createOverallProgress(2, (pct) => seen.push(pct));
    progress(0, 40); // 20
    progress(0, 30); // 15 — lower: silent
    progress(0, 100); // 50
    progress(1, 0); // 50 — same: silent
    progress(1, 100); // 100
    assert.deepEqual(seen, [20, 50, 100]);
});
