'use strict';

// lib/config/config.js — the unified ~/.config/launchers-launcher/config.json store (get / set / patch, the type check, the
// startup normalization, the stat-signature read cache). The backups + corrupt-file rescue: config-backups.test.js.
// XDG_CONFIG_HOME is pointed at a temp directory BEFORE the `require` (the module reads it at
// load time), so the test does not touch the real user config.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, useTempConfigHome } = require('../helpers/fs.js');

// Every get/set of the module reflects the current state on disk (cached by stat signature), so
// deleting the config folder between tests (`reset()`) is enough, no new XDG_CONFIG_HOME per test.
const { reset } = useTempConfigHome('gl-xdg-');
const config = require('../../lib/config/config.js');

test('get — a missing key returns the fallback', () => {
    reset();
    assert.deepEqual(config.get('theme', { theme: 'neon' }), { theme: 'neon' });
});

test('set — full replace, get returns it', () => {
    reset();
    config.set('theme', { theme: 'nintendo' });
    assert.deepEqual(config.get('theme', { theme: 'neon' }), { theme: 'nintendo' });
});

test('set / patch — a value that changes nothing does not rewrite the file (no fsync for a no-op)', () => {
    reset();
    config.set('language', 'hu');
    config.patch('usage', { a: 1 });
    const ino = fs.statSync(config.CONFIG_FILE).ino;
    config.set('language', 'hu');
    config.patch('usage', { a: 1 });
    assert.equal(fs.statSync(config.CONFIG_FILE).ino, ino, 'the atomic write (temp + rename) would make a new inode');
    config.set('language', 'en');
    assert.notEqual(fs.statSync(config.CONFIG_FILE).ino, ino);
});

test('getAll — a deep copy of the whole config', () => {
    reset();
    config.set('language', 'en');
    config.set('feedback', { sound: true });
    const all = config.getAll();
    assert.deepEqual(all, { language: 'en', feedback: { sound: true } });
    all.feedback.sound = false;
    assert.deepEqual(config.get('feedback'), { sound: true }, 'changing the copy does not change the store');
});

test('patch — field merge, the other keys stay untouched', () => {
    reset();
    config.set('display', { monitor: 'DP-3' });
    config.set('theme', { theme: 'win31' });
    config.patch('display', { sink: 'alsa_output.x' });
    assert.deepEqual(config.get('display', {}), { monitor: 'DP-3', sink: 'alsa_output.x' });
    assert.deepEqual(config.get('theme', {}), { theme: 'win31' });
});

test('patch — usage key increment logic, starts from zero for a missing id', () => {
    reset();
    const prev = config.get('usage', {}).steam;
    config.patch('usage', { steam: { count: (prev?.count || 0) + 1, lastLaunchedAt: '2026-01-01T00:00:00.000Z' } });
    assert.deepEqual(config.get('usage', {}), {
        steam: { count: 1, lastLaunchedAt: '2026-01-01T00:00:00.000Z' },
    });

    const prev2 = config.get('usage', {}).steam;
    config.patch('usage', { steam: { count: (prev2?.count || 0) + 1, lastLaunchedAt: '2026-01-02T00:00:00.000Z' } });
    assert.deepEqual(config.get('usage', {}), {
        steam: { count: 2, lastLaunchedAt: '2026-01-02T00:00:00.000Z' },
    });
});

test('patch — usage key leaves other ids untouched', () => {
    reset();
    config.patch('usage', { steam: { count: 3, lastLaunchedAt: '2026-01-01T00:00:00.000Z' } });
    config.patch('usage', { heroic: { count: 1, lastLaunchedAt: '2026-01-02T00:00:00.000Z' } });
    assert.deepEqual(config.get('usage', {}), {
        steam: { count: 3, lastLaunchedAt: '2026-01-01T00:00:00.000Z' },
        heroic: { count: 1, lastLaunchedAt: '2026-01-02T00:00:00.000Z' },
    });
});

test('set — an array key (launcherOrder) works too', () => {
    reset();
    config.set('launcherOrder', ['steam', 'heroic']);
    assert.deepEqual(config.get('launcherOrder', []), ['steam', 'heroic']);
});

test('invalid JSON in config.json -> get falls back to the fallback (does not throw)', () => {
    reset();
    fs.mkdirSync(path.dirname(config.CONFIG_FILE), { recursive: true });
    fs.writeFileSync(config.CONFIG_FILE, '{ not valid json');
    assert.deepEqual(config.get('theme', { theme: 'neon' }), { theme: 'neon' });
});

// A hand edit with a typo saved while the launcher runs: one write over the `{}` the broken file read as used to drop every other key.
test('config.json broken while running — get keeps the last intact values, a write sets the file aside and keeps the other keys', () => {
    reset();
    const { setCorruptionWarning } = require('../../lib/config/config-file.js');
    const warnings = [];
    setCorruptionWarning((m) => warnings.push(m));
    try {
        config.set('customLaunchers', [{ id: 'steam', name: 'Steam', cmd: 'steam', args: [] }]);
        config.set('language', 'en');
        const good = fs.readFileSync(config.CONFIG_FILE, 'utf8');
        fs.writeFileSync(config.CONFIG_FILE, good.replace(/\}\s*$/, ',}\n')); // a trailing comma
        assert.equal(config.get('language', 'hu'), 'en', 'the readers keep the last intact state');
        assert.equal(warnings.length, 1, 'the broken file is reported once');

        config.set('volumeStep', 5);
        const written = JSON.parse(fs.readFileSync(config.CONFIG_FILE, 'utf8'));
        assert.equal(written.language, 'en');
        assert.equal(written.customLaunchers.length, 1, 'the other keys survive the write');
        assert.equal(written.volumeStep, 5);
        const aside = fs.readdirSync(path.dirname(config.CONFIG_FILE)).filter((n) => n.startsWith('config.json.corrupt-'));
        assert.equal(aside.length, 1, 'the broken file is kept');
        assert.match(fs.readFileSync(path.join(path.dirname(config.CONFIG_FILE), aside[0]), 'utf8'), /,\}/);
        assert.equal(warnings.length, 2);
    } finally {
        setCorruptionWarning(() => {});
    }
});

test('a deleted config.json is a reset — the last intact state does not come back', () => {
    reset();
    config.set('language', 'en');
    fs.rmSync(config.CONFIG_FILE);
    assert.equal(config.get('language', 'hu'), 'hu');
    fs.writeFileSync(config.CONFIG_FILE, '{ broken');
    assert.equal(config.get('language', 'hu'), 'hu', 'no intact state in this run → the defaults');
    config.set('volumeStep', 5);
    assert.deepEqual(JSON.parse(fs.readFileSync(config.CONFIG_FILE, 'utf8')), { volumeStep: 5 });
});

test('after the write config.json is human-readable, real JSON', () => {
    reset();
    config.set('theme', { theme: 'nintendo' });
    const raw = fs.readFileSync(config.CONFIG_FILE, 'utf8');
    assert.deepEqual(JSON.parse(raw), { theme: { theme: 'nintendo' } });
});

// --- normalizeConfig (the key table itself: config-key-types.test.js) ---

test('normalizeConfig — deletes the bad key of the on-disk config.json + writes it back', () => {
    reset();
    fs.mkdirSync(path.dirname(config.CONFIG_FILE), { recursive: true });
    fs.writeFileSync(config.CONFIG_FILE, JSON.stringify({
        display: 'DP-3', theme: { theme: 'win31' }, language: ['hu'],
    }));
    const r = config.normalizeConfig();
    assert.equal(r.normalized, true);
    assert.deepEqual(r.dropped.sort(), ['display', 'language']);
    // the bad keys fall back to the default in the reader, the good key stays
    assert.equal(config.get('display', 'FALLBACK'), 'FALLBACK');
    assert.equal(config.get('language', 'FALLBACK'), 'FALLBACK');
    assert.deepEqual(config.get('theme'), { theme: 'win31' });
    // actually written back to the file (it does not just disappear on get)
    assert.deepEqual(JSON.parse(fs.readFileSync(config.CONFIG_FILE, 'utf8')), { theme: { theme: 'win31' } });
});

test('normalizeConfig — intact / missing config.json -> no write', () => {
    reset();
    assert.deepEqual(config.normalizeConfig(), { normalized: false, dropped: [], kept: [] });
    config.set('theme', { theme: 'neon' });
    const before = fs.readFileSync(config.CONFIG_FILE, 'utf8');
    assert.deepEqual(config.normalizeConfig(), { normalized: false, dropped: [], kept: [] });
    assert.equal(fs.readFileSync(config.CONFIG_FILE, 'utf8'), before);
});

// --- read cache (stat signature) ---

test('get — returns a deep copy: mutating the returned object does not leak back', () => {
    reset();
    config.set('recentGames', { ryujinx: [{ key: 'a', cover: null }] });
    const got = config.get('recentGames', {});
    got.ryujinx[0].cover = '/tmp/x.png';
    got.extra = true;
    assert.deepEqual(config.get('recentGames', {}), { ryujinx: [{ key: 'a', cover: null }] });
});

test('get — an EXTERNAL (manual) file edit is visible immediately (the cache is keyed on the stat signature)', () => {
    reset();
    config.set('language', 'hu');
    assert.equal(config.get('language', null), 'hu');
    // In-place overwrite (NOT temp+rename — same inode), like a text editor's save.
    fs.writeFileSync(config.CONFIG_FILE, JSON.stringify({ language: 'en' }));
    assert.equal(config.get('language', null), 'en');
});

test('get — after the file is deleted the fallback is returned (the cache does not keep stale data)', () => {
    reset();
    config.set('uiScale', 'large');
    assert.equal(config.get('uiScale', 'normal'), 'large');
    fs.rmSync(config.CONFIG_FILE);
    assert.equal(config.get('uiScale', 'normal'), 'normal');
});

// A KNOWN key with the wrong type does not go into the file (the next startup normalization
// would silently delete it); an unknown key is allowed.
test('set / patch — rejects a known key of the wrong type per KEY_TYPES, the file untouched', () => {
    reset();
    config.set('language', 'hu');
    assert.throws(() => config.set('language', 42), /type of key "language" is string, got: number/);
    assert.throws(() => config.set('customLaunchers', {}), /is array, got: object/);
    assert.throws(() => config.set('mainController', 'x'), /object-or-null/);
    assert.throws(() => config.patch('favoriteGames', { a: 1 }), /is array/);
    assert.equal(config.get('language'), 'hu');
    assert.equal(config.get('customLaunchers', 'missing'), 'missing');
    config.set('mainController', null); // object-or-null accepts null
    config.set('valamiUjKulcs', 42); // unknown key: allowed
    assert.equal(config.get('valamiUjKulcs'), 42);
});
