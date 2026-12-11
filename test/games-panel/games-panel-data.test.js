'use strict';

// renderer/games-panel/games-panel-data.js — the panel's loads against the real modules (stubbed `window.launcher`): a refresh keeps the
// focus on its row (the index is the VISIBLE list's), melonDS's background list survives a RetroArch system view, a new cover of an
// unchanged RetroArch set reaches the persistent ALL rows.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');

const gp = requireRenderer('games-panel/games-panel.js');
const { refreshGamesPanel, refreshGamesPanelAfterArtChange } = requireRenderer('games-panel/games-panel-data.js');

const { ROMS, flush, gamesPanelLauncher } = require('../helpers/games-panel-stub.js');
const launcherWith = gamesPanelLauncher;
const MELON = { ok: true, items: [{ id: 'nds1', name: 'Zz DS Game', path: '/nds/1.nds' }] };

async function openFresh(launcher) {
    gp.gamesPanel.reset();
    gp.setGamesPanelMemory(null);
    gp.setGamesPanelRetroUnified(null);
    gp.setGamesPanelRetroSig('');
    globalThis.launcher = launcher;
    gp.openGamesPanel();
    await flush();
}
const focusedName = () => gp.gamesPanelVisibleRows[gp.gamesPanelFocusIndex]?.name;
const focusRow = (name) => gp.focusGamesRow(gp.gamesPanelVisibleRows.findIndex((r) => r.name === name));

test('refreshGamesPanel — the focus deep in ALL stays on its game (not clamped to the root rows)', async () => {
    await openFresh(launcherWith({ melonds: async () => MELON }));
    focusRow('Rom 30');
    assert.equal(focusedName(), 'Rom 30');
    await refreshGamesPanel();
    await flush();
    assert.equal(focusedName(), 'Rom 30');
});

test('place memory — the melonDS rows arriving after the reopen do not move the restored focus', async () => {
    let release;
    await openFresh(launcherWith({ melonds: async () => MELON }));
    focusRow('Rom 30');
    gp.closeGamesPanel();
    globalThis.launcher = launcherWith({ melonds: () => new Promise((r) => { release = r; }) });
    gp.openGamesPanel();
    await flush();
    assert.equal(focusedName(), 'Rom 30');
    release(MELON);
    await flush();
    assert.equal(focusedName(), 'Rom 30');
});

test('melonDS answering while a RetroArch system is open — its rows are kept for the root', async () => {
    let release;
    await openFresh(launcherWith({ melonds: () => new Promise((r) => { release = r; }) }));
    await gp.openRetroSystem('SNES');
    gp.focusGamesRow(30);
    release(MELON);
    await flush();
    assert.equal(gp.gamesPanelFocusIndex, 30); // the system list's focus is untouched
    gp.backFromRetroSystem();
    assert.ok(gp.gamesPanelRows.some((r) => r.type === 'melonds-game'));
});

test('a cover change inside a system — the system focus stays, its list is re-queried with the new cover', async () => {
    let sys = ROMS;
    await openFresh(launcherWith({ systemGames: () => sys }));
    await gp.openRetroSystem('SNES');
    gp.focusGamesRow(30);
    sys = ROMS.map((g, i) => (i === 30 ? { ...g, cover: '/covers/manual.png' } : g));
    await refreshGamesPanelAfterArtChange();
    await flush();
    assert.equal(gp.gamesPanelFocusIndex, 30);
    assert.equal(gp.gamesPanelSystemGames[30].cover, '/covers/manual.png');
    gp.backFromRetroSystem();
});

test('an unchanged RetroArch set — a NEW cover reaches the persistent row, a lazily patched one is kept', async () => {
    let retro = ROMS.map((g, i) => (i === 3 ? { ...g, cover: '/ra/thumbs/Rom 03.png' } : g));
    await openFresh(launcherWith({ retro: () => retro }));
    const row = (name) => gp.gamesPanelRetroUnified.find((r) => r.name === name);
    row('Rom 05').cover = '/ra/thumbs/Rom 05.png'; // as the lazy batch does (the fresh answer within the TTL: null)
    retro = ROMS.map((g, i) => (i === 3 ? { ...g, cover: '/covers/manual.png' } : g));
    await refreshGamesPanel();
    await flush();
    assert.equal(row('Rom 03').cover, '/covers/manual.png');
    assert.equal(row('Rom 05').cover, '/ra/thumbs/Rom 05.png');
});

test('a cleared manual cover — refreshGamesPanelAfterArtChange rebuilds the rows from the fresh answer', async () => {
    let retro = ROMS.map((g, i) => (i === 3 ? { ...g, cover: '/covers/manual.png' } : g));
    await openFresh(launcherWith({ retro: () => retro }));
    retro = ROMS;
    await refreshGamesPanelAfterArtChange();
    await flush();
    assert.equal(gp.gamesPanelRetroUnified.find((r) => r.name === 'Rom 03').cover, null);
    gp.gamesPanel.reset();
});

test('refreshGamesPanel — a game hidden while the lists load stays hidden (no stale hiddenGames re-applied)', async () => {
    const filter = requireRenderer('games-panel/games-panel-filter.js');
    let release;
    globalThis.launcher = launcherWith({ games: () => new Promise((r) => { release = r; }) });
    gp.gamesPanel.reset();
    gp.openGamesPanel();
    await flush();
    filter.toggleGameHidden('steam-game-2');
    release({ ok: true, items: [] });
    await flush();
    assert.ok(filter.gamesHiddenGames.has('steam-game-2'));
    filter.toggleGameHidden('steam-game-2'); // back to the start state
    gp.gamesPanel.reset();
});

test('a ROM-folder list late for the opening budget (a NAS that is off) — the panel opens with the rest, the late rows come later', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] }); // the 3 s budget; `settle` runs on setImmediate
    const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
    const state = requireRenderer('state.js');
    state.setLaunchers([{ id: 'my-roms', name: 'My ROMs' }]);
    let releasePcsx2;
    let releaseCustom;
    gp.gamesPanel.reset();
    gp.setGamesPanelMemory(null);
    gp.setGamesPanelRows([]);
    globalThis.launcher = launcherWith({ overrides: {
        listEmulatorGames: ({ source }) => (source === 'pcsx2' ? new Promise((r) => { releasePcsx2 = r; }) : Promise.resolve({ ok: true, items: [] })),
        listCustomGames: () => new Promise((r) => { releaseCustom = r; }),
    } });
    gp.openGamesPanel();
    await settle();
    assert.equal(gp.gamesPanelRows.length, 0, 'within the budget the opening still waits');
    t.mock.timers.tick(3000);
    await settle();
    assert.ok(gp.gamesPanelRows.some((r) => r.type === 'game' && r.name === 'Steam A'), 'opened with the Steam rows');
    assert.ok(gp.gamesPanelVisibleRows.some((r) => r.name === 'Steam A'));
    releasePcsx2({ ok: true, items: [{ id: 'p1', name: 'PS2 Game', path: '/ps2/1.iso' }] });
    releaseCustom({ ok: true, items: [{ launcherId: 'my-roms', id: 'c1', name: 'Homebrew', path: '/roms/c1.bin' }] });
    await settle();
    assert.ok(gp.gamesPanelRows.some((r) => r.type === 'pcsx2-game' && r.name === 'PS2 Game'));
    assert.ok(gp.gamesPanelRows.some((r) => r.type === 'custom-game' && r.badge === 'MY ROMS'));
    assert.ok(gp.gamesPanelRows.some((r) => r.name === 'Steam A'), 'the earlier rows stay');
    gp.gamesPanel.reset();
    state.setLaunchers([]);
});
