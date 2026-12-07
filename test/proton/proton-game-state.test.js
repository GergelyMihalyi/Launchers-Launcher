'use strict';

// lib/proton/proton-game-state.js — the owning client of a key, its runner, and the resolved switch / value rows.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createProtonGameState } = require('../../lib/proton/proton-game-state.js');
const { createProtonStore } = require('../../lib/proton/proton-store.js');
const { fakeLog } = require('../helpers/ipc.js');

function fakeConfig(init = {}) {
    const data = { ...init };
    return { get: (k, fb) => (k in data ? JSON.parse(JSON.stringify(data[k])) : fb), set: (k, v) => { data[k] = v; } };
}

function make(init) {
    const log = fakeLog();
    const state = createProtonGameState({
        store: createProtonStore(fakeConfig(init)),
        log,
        readHeroicConfig: (appName) => {
            if (appName === 'boom') throw new Error('bad json');
            if (appName === 'wine') return { runner: { type: 'wine', name: 'Wine-GE' }, env: {} };
            return { runner: { type: 'proton', name: 'GE-Proton10-34' }, env: { PROTON_ENABLE_WAYLAND: '1' } };
        },
        readSteamConfig: (appid) => ({ runner: { type: 'proton', name: 'GE-Proton10-34', installed: appid !== '30' }, env: {}, wrapped: appid !== '20' }),
    });
    return { ...state, log };
}

test('clientOf — Heroic and Steam keys find their client and id; any other key → null', () => {
    const { clientOf } = make();
    assert.deepEqual([clientOf('heroic-game-ge').client.id, clientOf('heroic-game-ge').id], ['heroic', 'ge']);
    assert.deepEqual([clientOf('steam-game-10').client.id, clientOf('steam-game-10').id], ['steam', '10']);
    assert.equal(clientOf('retroarch-rom:/r/a.sfc'), null);
    assert.equal(clientOf(42), null);
});

test('gameState — a Proton runner with the client env merged into the switches; a wine runner is not Proton', () => {
    const { gameState } = make({ protonDefaults: { fsr4: true } });
    const ge = gameState('heroic-game-ge');
    assert.deepEqual([ge.client, ge.proton, ge.runner, ge.runnerMissing, ge.wrapped, ge.readsSwitches], ['heroic', true, 'GE-Proton10-34', false, true, true]);
    const sw = Object.fromEntries(ge.switches.map((s) => [s.id, s]));
    assert.equal(sw.fsr4.on, true, 'the global default');
    assert.equal(sw.wayland.heroic, '1', 'the client\'s own env is reported');
    const wine = gameState('heroic-game-wine');
    assert.deepEqual([wine.proton, wine.readsSwitches, wine.runner], [false, false, 'Wine-GE']);
    assert.equal(gameState('retroarch-rom:/r/a.sfc'), null);
});

test('gameState — Steam: a missing runner reads no switches; no wrapper → wrapped false', () => {
    const { gameState } = make();
    const missing = gameState('steam-game-30');
    assert.deepEqual([missing.proton, missing.runnerMissing, missing.readsSwitches], [true, true, false]);
    assert.equal(gameState('steam-game-20').wrapped, false);
});

test('gameState — a config read error → no runner, logged as a warning', () => {
    const { gameState, log } = make();
    const st = gameState('heroic-game-boom');
    assert.deepEqual([st.proton, st.runner], [false, '']);
    assert.ok(log.lines.some((l) => /Heroic config read failed \(boom\): bad json/.test(l)));
});
