'use strict';

// renderer/games-panel/games-panel-cover-picker.js — choosing / clearing a manual cover in the details card: the card shows the new
// picture at once (it kept the list row's old one), and the details refetch after the change is dropped once another game's card is open.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../helpers/renderer-env.js');

const { BTN } = requireRenderer('controller/controller-edge.js');
const details = requireRenderer('games-panel/games-panel-details.js');
const picker = requireRenderer('games-panel/games-panel-cover-picker.js');

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
const pad = (cross) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === BTN.cross && cross, value: 0 })), axes: [0, 0, 0, 0] });
const press = () => { picker.handleCoverPickerInput(pad(false)); picker.handleCoverPickerInput(pad(true)); };
const card = () => document.getElementById('gamesDetailsContent').innerHTML;
const PORTAL = { key: 'steam-game-620', name: 'Portal 2', cover: '/steam/620.jpg', kind: 'steam', params: { appid: '620' } };
const HADES = { key: 'steam-game-1145360', name: 'Hades', cover: '/steam/hades.jpg', kind: 'steam', params: { appid: '1145360' } };

function launcherWith(state) {
    return stubLauncher({
        getGameDetails: (req) => state.details(req),
        listCoverImages: async () => ({ ok: true, items: [{ path: '/home/u/Pictures/box.png', name: 'box.png', bytes: 10 }] }),
        setCoverOverride: async () => { state.override = '/ov/steam/620.png'; return { ok: true, dest: state.override }; },
        clearCoverOverride: async () => { state.override = null; return { ok: true }; },
    });
}
const answer = (state) => async () => ({ ok: true, cover: { override: state.override }, art: {} });

test('choose cover — the card shows the new manual cover; clear — the deleted file is not drawn again', async () => {
    const state = { override: null };
    state.details = answer(state);
    globalThis.launcher = launcherWith(state);
    details.gamesDetails.reset();
    details.gamesDetails.open({ ...PORTAL });
    await flush();
    assert.match(card(), /steam\/620\.jpg/);
    picker.openCoverPicker();
    await flush();
    press(); // ✕ on the only row: the image
    await flush();
    assert.match(card(), /ov\/steam\/620\.png/);
    // reopened with the list row's cover = the override (main applies it at the IPC boundary), then cleared
    details.gamesDetails.reset();
    details.gamesDetails.open({ ...PORTAL, cover: '/ov/steam/620.png' });
    await flush();
    picker.openCoverPicker();
    await flush();
    press(); // row 0 = "Clear"
    await flush();
    assert.doesNotMatch(card(), /ov\/steam\/620\.png/);
    details.gamesDetails.reset();
});

test('the refetch after a cover change is dropped when another game is shown meanwhile', async () => {
    const state = { override: null };
    let release = null;
    state.details = answer(state);
    globalThis.launcher = launcherWith(state);
    details.gamesDetails.reset();
    details.gamesDetails.open({ ...PORTAL });
    await flush();
    picker.openCoverPicker();
    await flush();
    state.details = () => new Promise((r) => { release = r; }); // the refetch hangs (a sleeping NAS)
    press();
    await flush();
    state.details = async () => ({ ok: true, cover: { override: null }, art: {}, marker: 'hades' });
    details.showGameDetailsEntry({ ...HADES });
    await flush();
    release({ ok: true, cover: { override: '/ov/steam/620.png' }, art: {}, marker: 'portal' });
    await flush();
    assert.equal(details.gameDetailsData.marker, 'hades');
    assert.doesNotMatch(card(), /620/);
    details.gamesDetails.reset();
});
