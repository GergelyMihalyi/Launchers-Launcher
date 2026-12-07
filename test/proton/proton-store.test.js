'use strict';

// lib/proton/proton-store.js — the global defaults (field-level merge) and the per-game override.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createProtonStore } = require('../../lib/proton/proton-store.js');
const { PROTON_SWITCH_IDS } = require('../../lib/proton/proton-switches.js');

function fakeConfig(init = {}) {
    const data = { ...init };
    return { get: (k, fb) => (k in data ? JSON.parse(JSON.stringify(data[k])) : fb), set: (k, v) => { data[k] = v; }, data };
}

test('defaults: all off unless set; a patch merges known boolean fields only', () => {
    const config = fakeConfig();
    const store = createProtonStore(config);
    assert.deepEqual(Object.keys(store.defaults()), PROTON_SWITCH_IDS);
    assert.ok(Object.values(store.defaults()).every((v) => v === false));
    store.setDefaults({ fsr4: true, bogus: true, hdr: 'yes' });
    store.setDefaults({ wayland: true });
    assert.equal(store.defaults().fsr4, true);
    assert.equal(store.defaults().wayland, true);
    assert.equal(store.defaults().hdr, false);
    assert.ok(!('bogus' in config.data.protonDefaults));
    assert.deepEqual(store.setDefaults(null), store.defaults());
});

test('per game: on / off stored, default removes the field and an empty game entry', () => {
    const config = fakeConfig();
    const store = createProtonStore(config);
    const key = 'heroic-game-abc';
    assert.deepEqual(store.gameOverrides(key), {});
    assert.equal(store.setGameMode(key, 'fsr4', 'on').ok, true);
    assert.equal(store.setGameMode(key, 'hdr', 'off').ok, true);
    assert.deepEqual(store.gameOverrides(key), { fsr4: true, hdr: false });
    store.setGameMode(key, 'fsr4', 'default');
    store.setGameMode(key, 'hdr', 'default');
    assert.deepEqual(config.data.protonGames, {});
});

test('per game: invalid key / switch / mode rejected; hand-edited junk dropped on read', () => {
    const store = createProtonStore(fakeConfig({ protonGames: { a: { fsr4: 'x', hdr: true }, b: [], c: { nope: true } } }));
    assert.deepEqual(store.games(), { a: { hdr: true } });
    for (const [k, id, m] of [['', 'fsr4', 'on'], ['k', 'nope', 'on'], ['k', 'fsr4', 'maybe'], [5, 'fsr4', 'on'], ['x'.repeat(5000), 'fsr4', 'on']]) {
        assert.equal(store.setGameMode(k, id, m).ok, false, `${k} ${id} ${m}`);
    }
});

test('per-game values: stored in protonGameValues, `\'\'` = automatic removes the field and an empty entry; junk rejected / dropped', () => {
    const config = fakeConfig({ protonGameValues: { junk: { fsr4Version: 'x', nope: '1' } } });
    const store = createProtonStore(config);
    const key = 'steam-game-10';
    assert.deepEqual(store.gameValues(key), {});
    assert.equal(store.setGameValue(key, 'fsr4Version', '4.0.0').ok, true);
    assert.equal(store.setGameValue(key, 'waylandMonitor', 'HDMI-A-1').ok, true);
    assert.deepEqual(store.gameValues(key), { fsr4Version: '4.0.0', waylandMonitor: 'HDMI-A-1' });
    assert.deepEqual(config.data.protonGames, undefined); // the switches' key is untouched
    for (const [k, id, v] of [[key, 'fsr4Version', '1'], [key, 'nope', '4.0.0'], [key, 'waylandMonitor', 'a b'], ['', 'fsr4Version', '4.0.0'],
        [key, 'fsr4Version', null]]) {
        assert.equal(store.setGameValue(k, id, v).ok, false, `${k} ${id} ${v}`);
    }
    store.setGameValue(key, 'fsr4Version', '');
    store.setGameValue(key, 'waylandMonitor', '');
    assert.deepEqual(config.data.protonGameValues, {}); // the junk entry was dropped on the way too
});
