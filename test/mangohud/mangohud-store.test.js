'use strict';

// lib/mangohud/mangohud-store.js — the global settings + the per-game override.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMangohudStore } = require('../../lib/mangohud/mangohud-store.js');

function fakeConfig(init = {}) {
    const data = { ...init };
    return { get: (k, fb) => (k in data ? JSON.parse(JSON.stringify(data[k])) : fb), set: (k, v) => { data[k] = v; }, data };
}

test('settings — a valid patch is merged, an invalid one stores nothing; reset keeps on/off', () => {
    const config = fakeConfig();
    const s = createMangohudStore(config);
    assert.equal(s.settings().enabled, false);
    assert.deepEqual(s.setSettings({ enabled: true, size: 'large' }).settings.size, 'large');
    assert.deepEqual(s.setSettings({ size: 'huge' }), { ok: false });
    assert.equal(config.data.mangohud.size, 'large');
    const r = s.resetLook();
    assert.equal(r.settings.size, 'medium');
    assert.equal(r.settings.enabled, true);
});

test('per game — default / on / off, the effective value follows the global default', () => {
    const config = fakeConfig({ mangohudGames: { bad: 'x', 'pcsx2-game-a': true } });
    const s = createMangohudStore(config);
    assert.equal(s.gameMode('pcsx2-game-a'), 'on');
    assert.equal(s.gameMode('bad'), 'default'); // an invalid entry is ignored
    assert.equal(s.enabledFor('other'), false);
    s.setSettings({ enabled: true });
    assert.equal(s.enabledFor('other'), true);
    assert.deepEqual(s.setGameMode('other', 'off'), { ok: true, mode: 'off' });
    assert.equal(s.enabledFor('other'), false);
    s.setGameMode('pcsx2-game-a', 'default');
    assert.deepEqual(config.data.mangohudGames, { other: false });
    assert.deepEqual(s.setGameMode('k', 'maybe'), { ok: false });
    assert.deepEqual(s.setGameMode('', 'on'), { ok: false });
});
