'use strict';

// renderer/games-panel/games-panel.js — the panel's lifecycle against the real modules (stubbed `window.launcher`): input during the
// opening load / on the "list failed" screen acts on nothing (it acted on the previous open's rows), and the place memory finds the
// RetroArch system and its ROM in the SHOWN lists (a △ filter / hidden ROMs).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { flush, gamesPanelLauncher } = require('../helpers/games-panel-stub.js');

const { BTN } = requireRenderer('controller/controller-edge.js');
const gp = requireRenderer('games-panel/games-panel.js');
const { handleGamesPanelInput } = requireRenderer('games-panel/games-panel-input.js');
const { refreshGamesPanel } = requireRenderer('games-panel/games-panel-data.js');
const { systemGamesView } = requireRenderer('games-panel/games-panel-search.js');
const facets = requireRenderer('games-panel/games-panel-facets.js');
const filter = requireRenderer('games-panel/games-panel-filter.js');

const pad = (cross) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === BTN.cross && cross, value: 0 })), axes: [0, 0, 0, 0] });
const pressCross = () => { handleGamesPanelInput(pad(false)); handleGamesPanelInput(pad(true)); handleGamesPanelInput(pad(false)); };

function reset() {
    gp.gamesPanel.reset();
    gp.setGamesPanelMemory(null);
    gp.setGamesPanelRetroUnified(null);
    gp.setGamesPanelRetroSig('');
}

test('reopening — ✕ while the lists load launches nothing (the previous open\'s rows are gone)', async () => {
    reset();
    const launched = [];
    globalThis.launcher = gamesPanelLauncher({ overrides: { launchGame: async (p) => { launched.push(p); return { ok: true }; } } });
    gp.openGamesPanel();
    await flush();
    assert.ok(gp.gamesPanelVisibleRows.length > 0);
    gp.closeGamesPanel();
    globalThis.launcher = gamesPanelLauncher({
        games: () => new Promise(() => {}), // a slow source: the panel stays on its loader
        overrides: { launchGame: async (p) => { launched.push(p); return { ok: true }; } },
    });
    gp.openGamesPanel();
    await flush();
    assert.equal(gp.gamesPanelVisibleRows.length, 0);
    pressCross();
    assert.deepEqual(launched, []);
    gp.gamesPanel.reset();
});

test('the "list failed" screen — ✕ launches nothing', async () => {
    reset();
    const launched = [];
    const overrides = { launchGame: async (p) => { launched.push(p); return { ok: true }; } };
    globalThis.launcher = gamesPanelLauncher({ overrides });
    gp.openGamesPanel();
    await flush();
    globalThis.launcher = gamesPanelLauncher({ games: async () => ({ ok: false, items: [] }), overrides });
    await refreshGamesPanel();
    await flush();
    assert.equal(gp.gamesPanelVisibleRows.length, 0);
    pressCross();
    assert.deepEqual(launched, []);
    gp.gamesPanel.reset();
});

test('place memory inside a system under a △ filter — the reopen goes back into the system, onto the ROM', async () => {
    reset();
    facets.storeGamesFacetFilter({ ...facets.FACET_FILTER_NONE, unplayed: true }); // the RETRO chip then lists ROMs flat, no system rows
    globalThis.launcher = gamesPanelLauncher();
    gp.setGamesPanelMemory({ source: 'retro', query: '', focusIndex: 0, focusKey: 'sys:SNES', system: 'SNES', systemFocusKey: '/r/30.sfc' });
    gp.gamesPanel.open();
    await flush();
    assert.equal(gp.gamesPanelSystem, 'SNES');
    assert.equal(systemGamesView()[gp.gamesPanelFocusIndex].path, '/r/30.sfc');
    gp.backFromRetroSystem();
    gp.gamesPanel.reset();
    facets.storeGamesFacetFilter(facets.FACET_FILTER_NONE);
});

test('openRetroSystem with a remembered ROM — the focus is found in the shown list (hidden ROMs drop out of it)', async () => {
    reset();
    globalThis.launcher = gamesPanelLauncher();
    filter.applyHiddenGamesFromMain(['retroarch:SNES:Rom 05', 'retroarch:SNES:Rom 06']);
    gp.openGamesPanel();
    await flush();
    await gp.openRetroSystem('SNES', '/r/30.sfc');
    assert.equal(systemGamesView()[gp.gamesPanelFocusIndex].path, '/r/30.sfc');
    gp.backFromRetroSystem();
    filter.applyHiddenGamesFromMain([]);
    gp.gamesPanel.reset();
});

test('opened on the melonDS chip — it waits for the background list (a loader), not falling back to ALL', async () => {
    reset();
    let release;
    globalThis.launcher = gamesPanelLauncher({ melonds: () => new Promise((r) => { release = r; }) });
    gp.openGamesPanel('melonds');
    await flush();
    assert.equal(gp.gamesPanelSource, 'melonds');
    assert.match(document.getElementById('gamesPanelContent').innerHTML, /launcher-loader/);
    release({ ok: true, items: [{ id: 'nds1', name: 'DS Game', path: '/nds/1.nds' }] });
    await flush();
    assert.equal(gp.gamesPanelSource, 'melonds');
    assert.deepEqual(gp.gamesPanelVisibleRows.map((r) => r.type), ['melonds-game']);
    gp.gamesPanel.reset();
});

test('opened on the melonDS chip, its list comes back empty — the panel falls back to ALL', async () => {
    reset();
    globalThis.launcher = gamesPanelLauncher({ melonds: async () => ({ ok: true, items: [] }) });
    gp.openGamesPanel('melonds');
    await flush();
    assert.equal(gp.gamesPanelSource, 'all');
    gp.gamesPanel.reset();
});
