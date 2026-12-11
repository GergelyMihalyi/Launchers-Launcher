'use strict';

// A `window.launcher` stub for the Games panel's renderer tests (test/games-panel/): 3 Steam games, one RetroArch system (SNES) of 40
// ROMs, the melonDS background source; `retro` / `melonds` / `systemGames` / `games` are functions, so a test can change the next answer
// or hold one back. `flush` lets the panel's promise chains (IPC answers, background loads) settle.

const { stubLauncher } = require('./renderer-env.js');

const ROMS = Array.from({ length: 40 }, (_, i) => ({ label: `Rom ${String(i).padStart(2, '0')}`, path: `/r/${i}.sfc`, cover: null }));
const STEAM = ['A', 'B', 'C'].map((n, i) => ({ source: 'steam', appid: String(i + 1), name: `Steam ${n}` }));

async function flush() {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
}

function gamesPanelLauncher({
    games = async () => ({ ok: true, items: STEAM }), retro = () => ROMS, melonds = async () => ({ ok: true, items: [] }),
    systemGames = () => ROMS, hiddenGames = [], overrides = {},
} = {}) {
    return stubLauncher({
        listGames: () => games(),
        listRetroarchSystems: async () => ({ ok: true, items: [{ system: 'SNES', count: ROMS.length }] }),
        listRetroarchAllGames: async () => ({ ok: true, items: [{ system: 'SNES', games: retro() }] }),
        listRetroarchGames: async () => ({ ok: true, items: systemGames() }),
        listEmulatorGames: async ({ source }) => (source === 'melonds' ? melonds() : { ok: true, items: [] }),
        listCustomGames: async () => ({ ok: true, items: [] }),
        getFavoriteGames: async () => [],
        getPref: async (key) => (key === 'hiddenGames' ? hiddenGames : undefined),
        getGamesSortStats: async () => ({ ok: true, items: {} }),
        getRomAccess: async () => ({ ok: true, items: [] }),
        noteGamesSeen: async () => ({ ok: true, newKeys: [] }),
        ...overrides,
    });
}

module.exports = { ROMS, STEAM, flush, gamesPanelLauncher };
