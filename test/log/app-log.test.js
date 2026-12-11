'use strict';

// lib/log/app-log.js — `createLogger` (size-based rotation, on a temp file) + the ONE shared app logger.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('../helpers/fs.js');
const { createLogger, appLog, appLogFile } = require('../../lib/log/app-log.js');
const { dataHome } = require('../../lib/xdg.js');

test('createLogger — the log is written to a file, with a timestamp prefix', async () => {
    const dir = tmpDir('gl-log-');
    const logFile = path.join(dir, 'test.log');
    const log = createLogger(logFile, 1024 * 1024);
    log('first message');
    await new Promise((resolve) => setTimeout(resolve, 50)); // fs.appendFile is asynchronous
    const content = fs.readFileSync(logFile, 'utf8');
    assert.match(content, /^\[\d{4}-\d{2}-\d{2}T.+\] first message\n$/);
});

test('createLogger — rotation: above the size limit the old content goes to .1', async () => {
    const dir = tmpDir('gl-log-');
    const logFile = path.join(dir, 'test.log');
    const log = createLogger(logFile, 10); // a trivially small limit - rotates after the first line
    log('aaaaaaaaaaaaaaaaaaaa');
    await new Promise((resolve) => setTimeout(resolve, 50));
    log('bbbbbbbbbbbbbbbbbbbb');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(fs.existsSync(`${logFile}.1`), 'the old content went to .1');
    assert.match(fs.readFileSync(logFile, 'utf8'), /bbbbbbbbbbbbbbbbbbbb/);
});

test('createLogger — log.warn / log.error with an explicit level marker', async () => {
    const dir = tmpDir('gl-log-');
    const logFile = path.join(dir, 'test.log');
    const log = createLogger(logFile, 1024 * 1024);
    log.warn('figyelj');
    await new Promise((resolve) => setTimeout(resolve, 20));
    log.error('trouble');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n');
    assert.match(lines[0], /^\[[^\]]+\] WARN figyelj$/);
    assert.match(lines[1], /^\[[^\]]+\] ERROR trouble$/);
});

test('createLogger — a burst of lines lands in order, in fewer appends than lines', async (t) => {
    const dir = tmpDir('gl-log-');
    const logFile = path.join(dir, 'test.log');
    const appends = t.mock.method(fs, 'appendFile');
    const log = createLogger(logFile, 1024 * 1024);
    for (let i = 0; i < 50; i++) log(`line ${i}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => l.replace(/^\[[^\]]+\] /, ''));
    assert.deepEqual(lines, Array.from({ length: 50 }, (_, i) => `line ${i}`));
    assert.equal(appends.mock.callCount(), 2, 'the first line at once, the rest queued behind it as one chunk');
});

test('createLogger — flushSync writes the queued lines at once (the exit paths: app.exit does not wait)', () => {
    const dir = tmpDir('gl-log-');
    const logFile = path.join(dir, 'test.log');
    const log = createLogger(logFile, 1024 * 1024);
    log('first'); // in flight (async)
    log('second'); // queued
    log.flushSync();
    assert.match(fs.readFileSync(logFile, 'utf8'), /\] second\n/);
    log.flushSync(); // nothing queued: no-op
});

test('createLogger — log.sync writes its line at once even past an append in flight (bootstrap\'s fatal line before app.exit)', () => {
    const dir = tmpDir('gl-log-');
    const logFile = path.join(dir, 'test.log');
    const log = createLogger(logFile, 1024 * 1024);
    log('earlier'); // in flight (async) — before `ready` an app.exit() drops it
    log.sync('fatal');
    assert.match(fs.readFileSync(logFile, 'utf8'), /\] fatal\n/);
});

test('appLog — ONE instance per process (bootstrap.js and main.js share the rotation count), under the data home', () => {
    assert.equal(appLog(), appLog());
    assert.equal(appLogFile(), path.join(dataHome(), 'launchers-launcher.log'));
});
