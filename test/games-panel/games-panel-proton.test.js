'use strict';

// renderer/games-panel/games-panel-proton.js — the pure helpers of the details view's Proton row and switch list.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const {
    nextProtonValue, protonListItems, protonRowLabel, protonSwitchValue, protonValueText,
} = requireRenderer('games-panel/games-panel-proton.js');

const t = (k, p) => (p ? `${k}(${Object.values(p).join(',')})` : k);
const sw = (extra) => ({ id: 'hdr', requires: 'wayland', mode: 'default', defaultOn: false, on: false, heroic: null, blocked: false, active: false, ...extra });

test('protonRowLabel — the active switches, or "nothing on"', () => {
    assert.equal(protonRowLabel({ switches: [sw({ id: 'wayland', active: true }), sw({ id: 'hdr' }), sw({ id: 'fsr4', active: true })] }, t),
        'games.detailsProton: proton.sw.wayland · proton.sw.fsr4');
    assert.equal(protonRowLabel({ switches: [] }, t), 'games.detailsProton: games.protonNone');
});

test('protonSwitchValue — default says which way; Heroic\'s value and a missing requirement are notes', () => {
    assert.deepEqual(protonSwitchValue(sw({ defaultOn: true }), t), { value: 'games.protonDefault(settings.valueOn)', notes: [] });
    assert.deepEqual(protonSwitchValue(sw({ mode: 'off' }), t).value, 'settings.valueOff');
    assert.deepEqual(protonSwitchValue(sw({ mode: 'on', on: true, blocked: true }), t).notes, ['games.protonNeeds(proton.sw.wayland)']);
    assert.deepEqual(protonSwitchValue(sw({ heroic: '1' }), t).notes, ['games.protonInHeroic(settings.valueOn)']);
    assert.deepEqual(protonSwitchValue(sw({ heroic: '4.1.1' }), t).notes, ['games.protonInHeroic(4.1.1)']);
    // a `value` switch (Zink): main says whether the client's value turns it on
    assert.deepEqual(protonSwitchValue(sw({ id: 'zink', heroic: 'zink', heroicOn: true }), t, 'steam').notes, ['games.protonInSteam(settings.valueOn)']);
    assert.deepEqual(protonSwitchValue(sw({ id: 'zink', heroic: 'radeonsi', heroicOn: false }), t).notes, ['games.protonInHeroic(radeonsi)']);
});

const val = (extra) => ({ id: 'fsr4Version', requires: 'fsr4', value: '', heroic: null, blocked: false, active: false,
    options: [{ value: '4.1.1', label: '4.1.1' }, { value: '4.0.0', label: '4.0.0' }], ...extra });

test('nextProtonValue — automatic → the choices → automatic; a value no longer offered → automatic', () => {
    assert.deepEqual(['', '4.1.1', '4.0.0', '3.9.9'].map((value) => nextProtonValue(val({ value }))), ['4.1.1', '4.0.0', '', '']);
    assert.equal(nextProtonValue(val({ options: [] })), '');
});

test('protonListItems — each value row right under the switch it needs', () => {
    const info = { switches: [sw({ id: 'wayland' }), sw({ id: 'hdr' }), sw({ id: 'fsr4' })],
        values: [val({ id: 'waylandMonitor', requires: 'wayland' }), val()] };
    assert.deepEqual(protonListItems(info).map((i) => `${i.kind}:${i.id}`),
        ['switch:wayland', 'value:waylandMonitor', 'switch:hdr', 'switch:fsr4', 'value:fsr4Version']);
    assert.deepEqual(protonListItems({ switches: [sw({ id: 'fsr4' })] }).length, 1); // an old payload without values
});

test('protonRowLabel — an active value follows its switch', () => {
    const info = { switches: [sw({ id: 'fsr4', active: true })], values: [val({ value: '4.0.0', active: true })] };
    assert.equal(protonRowLabel(info, t), 'games.detailsProton: proton.sw.fsr4 4.0.0');
});

test('protonValueText — automatic / the choice\'s label; not offered, the client\'s own value and a missing requirement are notes', () => {
    assert.deepEqual(protonValueText(val(), t), { value: 'proton.valAuto.fsr4Version', notes: [] });
    const mon = val({ id: 'waylandMonitor', requires: 'wayland', value: 'DP-3', options: [{ value: 'DP-3', label: 'DP-3 — 2560×1080' }] });
    assert.equal(protonValueText(mon, t).value, 'DP-3 — 2560×1080');
    assert.deepEqual(protonValueText(val({ value: '3.9.9' }), t), { value: '3.9.9', notes: ['proton.valMissing.fsr4Version'] });
    assert.deepEqual(protonValueText(val({ heroic: '1' }), t, 'steam').notes, ['games.protonInSteam(settings.valueOn)']);
    assert.deepEqual(protonValueText(val({ value: '4.0.0', blocked: true }), t).notes, ['games.protonNeeds(proton.sw.fsr4)']);
});
