'use strict';

// lib/config/per-game-map.js — one per-game config map: normalized read, shared limits, "the default is no entry"; the PER_GAME_KEYS
// registry (every per-game config key is one row, and the stores build on it).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
    createPerGameMap, booleanValue, fieldsValue, PER_GAME_KEYS, MAX_GAME_KEY, MAX_GAMES,
} = require('../../lib/config/per-game-map.js');
const { KEY_TYPES } = require('../../lib/config/config-key-types.js');

const root = path.join(__dirname, '..', '..');

function fakeConfig(data = {}) {
    return { data, get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; } };
}

test('createPerGameMap — read normalized: invalid and default entries dropped, a non-object map = empty', () => {
    const config = fakeConfig({ mangohudGames: { a: true, b: 'yes', c: false, '': true } });
    const map = createPerGameMap(config, 'mangohudGames', { normalize: booleanValue });
    assert.deepEqual(map.all(), { a: true, c: false });
    assert.equal(map.get('a'), true);
    assert.equal(map.get('c'), false);
    assert.equal(map.get('b'), null);
    assert.equal(map.get(5), null);
    config.data.mangohudGames = [];
    assert.deepEqual(map.all(), {});
});

test('createPerGameMap — set: a value stored, null / the default removes the entry, invalid key / value refused', () => {
    const config = fakeConfig();
    const map = createPerGameMap(config, 'frameGenFpsCap', { normalize: booleanValue, isDefault: (v) => v === true });
    assert.deepEqual(map.set('k', false), { ok: true, value: false });
    assert.deepEqual(config.data.frameGenFpsCap, { k: false });
    assert.deepEqual(map.set('k', true), { ok: true, value: null }, 'the default is no entry');
    assert.deepEqual(config.data.frameGenFpsCap, {});
    map.set('k', false);
    assert.deepEqual(map.set('k', null), { ok: true, value: null });
    assert.deepEqual(map.set('', false), { ok: false, error: 'invalid-key' });
    assert.deepEqual(map.set('x'.repeat(MAX_GAME_KEY + 1), false), { ok: false, error: 'invalid-key' });
    assert.ok(map.set('x'.repeat(MAX_GAME_KEY), false).ok, 'a RetroArch ROM key may be long');
    assert.deepEqual(map.set('k', 'off'), { ok: false, error: 'invalid-value' });
});

test('createPerGameMap — at most MAX_GAMES games: a new one refused, an existing one still changes', () => {
    const full = Object.fromEntries(Array.from({ length: MAX_GAMES }, (_, i) => [`g${i}`, 2]));
    const config = fakeConfig({ frameGenGames: full });
    const map = createPerGameMap(config, 'frameGenGames', {
        normalize: (v) => ([2, 3, 4].includes(Number(v)) ? Number(v) : 0), isDefault: (n) => n === 0,
    });
    assert.deepEqual(map.set('new', 3), { ok: false, error: 'too-many' });
    assert.ok(map.set('g0', 3).ok);
    assert.ok(map.set('g1', 0).ok, 'removing is always allowed');
    assert.ok(map.set('new', 3).ok);
});

test('fieldsValue — only the known ids with a valid value; nothing left = the default (the entry goes)', () => {
    const config = fakeConfig({ protonGames: { a: { hdr: true, nope: true, fsr4: 'x' }, b: { nope: true }, c: [] } });
    const map = createPerGameMap(config, 'protonGames', fieldsValue(['hdr', 'fsr4'], (_id, v) => typeof v === 'boolean'));
    assert.deepEqual(map.all(), { a: { hdr: true } });
    assert.deepEqual(map.set('a', {}), { ok: true, value: null });
    assert.deepEqual(config.data.protonGames, {});
});

test('createPerGameMap — only for a PER_GAME_KEYS row', () => {
    assert.throws(() => createPerGameMap(fakeConfig(), 'favoriteGames', { normalize: booleanValue }), /PER_GAME_KEYS/);
});

test('PER_GAME_KEYS — every row is an `object` config key, and some lib/ module builds its map on createPerGameMap', () => {
    const src = [];
    const walk = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js')) src.push(fs.readFileSync(p, 'utf8'));
        }
    };
    walk(path.join(root, 'lib'));
    const all = src.join('\n');
    for (const { key } of PER_GAME_KEYS) {
        assert.equal(KEY_TYPES[key], 'object', `${key}: not an object config key`);
        assert.ok(all.includes(`createPerGameMap(config, '${key}'`), `${key}: no createPerGameMap(config, '${key}', …) in lib/`);
    }
});
