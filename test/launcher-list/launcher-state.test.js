'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLauncherState } = require('../../lib/launcher-list/launcher-state.js');

// A stub `launchersLib`: the stored list + the variant map come from the test's mutable state.
function makeState(disk) {
    const handed = [];
    const launchersLib = {
        readCustomLaunchers: () => disk.launchers,
        readLauncherOrder: () => disk.order,
        orderLaunchers: (order, list) => [...list].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)),
        applyAccentOverrides: (list, accents) => list.map((l) => (accents[l.id] ? { ...l, accent: accents[l.id] } : l)),
        applyCategories: (list) => list.map((l) => ({ ...l, category: 'games' })),
        readCustomSections: () => [],
        appVariantsFromLaunchers: () => disk.variants,
    };
    const config = { get: (key, fallback) => (key === 'launcherAccents' ? { steam: '#123456' } : fallback) };
    const state = createLauncherState({ launchersLib, catalog: [], config, setAppVariants: (map) => handed.push(map) });
    return { state, handed };
}

test('load builds the ordered, accented, categorized list and keeps the raw one', () => {
    const disk = { launchers: [{ id: 'heroic' }, { id: 'steam' }], order: ['steam', 'heroic'], variants: { steam: 'native' } };
    const { state } = makeState(disk);
    state.load();
    assert.deepEqual(state.raw(), disk.launchers);
    assert.deepEqual(state.list(), [
        { id: 'steam', accent: '#123456', category: 'games' },
        { id: 'heroic', category: 'games' },
    ]);
});

test('load reports a variant change, but not the first load or an unchanged map', () => {
    const disk = { launchers: [], order: [], variants: { steam: 'native' } };
    const { state, handed } = makeState(disk);
    assert.equal(state.load(), false, 'the first load does not count');
    assert.equal(state.load(), false, 'unchanged');
    disk.variants = { steam: 'flatpak' };
    assert.equal(state.load(), true);
    assert.deepEqual(handed, [{ steam: 'native' }, { steam: 'flatpak' }], 'xdg gets the map only when it changed');
    assert.equal(state.variantsKey(), JSON.stringify([['steam', 'flatpak']]));
});

test('setList replaces the active list until the next load', () => {
    const disk = { launchers: [{ id: 'a' }], order: [], variants: {} };
    const { state } = makeState(disk);
    state.load();
    state.setList([{ id: 'x' }]);
    assert.deepEqual(state.list(), [{ id: 'x' }]);
    state.load();
    assert.deepEqual(state.list(), [{ id: 'a', category: 'games' }]);
});
