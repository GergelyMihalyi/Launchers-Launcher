// @ts-check
'use strict';

// Proton switches IPC: a game's switch states + value rows for the details view (`get-proton-game`), its per-game choice
// (`set-proton-game`, `set-proton-game-value`), the cover badge (`get-proton-games`: the games with a switch active + Proton's logo), and
// `launchEnv(key)` — the launch-time env (lib/launch/game-launch-env.js `envProviders`). A game's state comes from
// lib/proton/proton-game-state.js: Heroic games (the env goes through a fresh Heroic, lib/ipc/launch-ipc.js `launchHeroicGame`) and Steam
// games (through the launch-option wrapper's env file, lib/ipc/steam-env-ipc.js) with a Proton runner; the global defaults are the
// `protonDefaults` pref (lib/prefs.js). Background: docs/dev/proton.md

const { pathToFileURL } = require('url');
const { requireDeps } = require('./require-deps.js');
const { defaultSteamRoot } = require('../launchers/steam-library.js');
const { findProtonLogo } = require('../proton/proton-logo.js');
const { createProtonStore } = require('../proton/proton-store.js');
const { createProtonValueOptions } = require('../proton/proton-value-options.js');
const { createProtonGameState } = require('../proton/proton-game-state.js');
const { protonSwitchEnv } = require('../proton/proton-switches.js');
const { readHeroicProtonConfig, listHeroicAppNames } = require('../proton/heroic-proton-config.js');
const { readSteamProtonConfig, listWrappedSteamAppIds } = require('../proton/steam-proton-config.js');
const { gameKey } = require('../../shared/game-key.js');

/**
 * @param {Object} deps
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} deps.config
 * @param {((msg: string) => void) & { warn: (msg: string) => void }} deps.log
 * @param {typeof readHeroicProtonConfig} [deps.readHeroicConfig] for tests
 * @param {typeof listHeroicAppNames} [deps.listAppNames] for tests
 * @param {(appid: string) => ReturnType<typeof readSteamProtonConfig>} [deps.readSteamConfig] for tests
 * @param {() => string[]} [deps.listSteamAppIds] the Steam games whose launch option runs the wrapper (tests)
 * @param {() => void} [deps.onEnvChanged] a setting that changes a game's launch env was saved (the Steam env files' resync,
 *   lib/ipc/steam-env-ipc.js)
 * @param {() => string|null} [deps.findLogo] for tests
 * @param {() => Promise<Record<string, Array<{ value: string, label: string }>>>} [deps.valueOptions] the value rows' choices (tests)
 */
function createProtonHandlers(deps) {
    const {
        config, log, readHeroicConfig = readHeroicProtonConfig, listAppNames = listHeroicAppNames,
        readSteamConfig = (appid) => readSteamProtonConfig(appid), listSteamAppIds = () => listWrappedSteamAppIds(),
        findLogo = () => findProtonLogo(defaultSteamRoot()), onEnvChanged = () => {}, valueOptions = createProtonValueOptions().options,
    } = deps;
    requireDeps(deps, ['config', 'log'], 'createProtonHandlers');
    const store = createProtonStore(config);

    const { clientOf, gameState } = createProtonGameState({ store, readHeroicConfig, readSteamConfig, log });

    /** The value rows' choices; a failed lookup = no choice (the row still shows and resets). */
    async function optionsOrEmpty() {
        try {
            return (await valueOptions()) || {};
        } catch (err) {
            log.warn(`[proton] value choices lookup failed: ${err.message}`);
            return {};
        }
    }

    /**
     * @param {unknown} key → `{ ok, available, client, runner, runnerMissing, wrapped, readsSwitches, switches, values }` (`available:
     *   false` = no Proton runner / not a client's game; `wrapped: false` = a Steam game whose launch option lacks the wrapper; `values` =
     *   the value rows, each with its `options` [{ value, label }])
     */
    async function getGame(key) {
        const st = gameState(key);
        if (!st || !st.proton) {
            return {
                ok: true, available: false, client: st ? st.client : '', runner: st ? st.runner : '', readsSwitches: false, switches: [], values: [],
            };
        }
        const options = await optionsOrEmpty();
        return {
            ok: true, available: true, client: st.client, runner: st.runner, runnerMissing: st.runnerMissing, wrapped: st.wrapped,
            readsSwitches: st.readsSwitches, switches: st.switches,
            values: st.values.map((v) => ({ ...v, options: Array.isArray(options[v.id]) ? options[v.id] : [] })),
        };
    }

    /** @param {{ key?: unknown, id?: unknown, mode?: unknown }} payload → the fresh `getGame` payload */
    async function setGame(payload) {
        const p = payload || {};
        if (!clientOf(p.key)) return { ok: false };
        const res = store.setGameMode(p.key, p.id, p.mode);
        if (!res.ok) return { ok: false };
        log(`[proton] ${p.key}: ${p.id} = ${p.mode}`);
        onEnvChanged();
        return getGame(p.key);
    }

    /** @param {{ key?: unknown, id?: unknown, value?: unknown }} payload `value: ''` = automatic → the fresh `getGame` payload */
    async function setGameValue(payload) {
        const p = payload || {};
        if (!clientOf(p.key)) return { ok: false };
        const res = store.setGameValue(p.key, p.id, p.value);
        if (!res.ok) return { ok: false };
        log(`[proton] ${p.key}: ${p.id} = ${p.value || 'auto'}`);
        onEnvChanged();
        return getGame(p.key);
    }

    /**
     * The cover badge's data: `{ ok, games: [<key>], badge }` — the Heroic games (with a config) and the Steam games (with the wrapper in
     * their launch option) that will run with at least one switch active (ours or the client's own); `badge` = Proton's logo from the
     * Steam cache as a `file://` URL, `null` → the renderer's own drawing.
     */
    function listGames() {
        const games = [];
        const keys = [
            ...listAppNames().map((appName) => gameKey('heroic', appName)),
            ...listSteamAppIds().map((appid) => gameKey('steam', appid)),
        ];
        for (const key of keys) {
            const st = gameState(key);
            if (st && st.proton && st.wrapped && st.switches.some((s) => s.active)) games.push(key);
        }
        let badge = null;
        try {
            const logo = findLogo();
            if (logo) badge = pathToFileURL(logo).href;
        } catch (err) {
            log(`[proton] logo lookup error: ${err.message}`);
        }
        return { ok: true, games, badge };
    }

    /**
     * The launch-time env of a game: empty for anything but a client's game with a Proton runner.
     * @param {string} key the per-game key (lib/ipc/launch-ipc.js)
     * @param {{ quiet?: boolean }} [opts] `quiet` = no log line (the Steam env files' resync, lib/ipc/steam-env-ipc.js)
     * @returns {Record<string, string>}
     */
    function launchEnv(key, opts = {}) {
        const st = gameState(key);
        if (!st || !st.proton) return {};
        const env = protonSwitchEnv(st.switches, st.values);
        if (Object.keys(env).length && !opts.quiet) log(`[proton] ${key}: ${Object.keys(env).join(' ')} (${st.runner || '?'})`);
        return env;
    }

    return { getGame, setGame, setGameValue, launchEnv, listGames };
}

/**
 * @param {Parameters<typeof createProtonHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerProtonIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerProtonIpc');
    const h = createProtonHandlers(deps);
    ipcMain.handle('get-proton-game', (event, key) => h.getGame(key));
    ipcMain.handle('set-proton-game', (event, payload) => h.setGame(payload));
    ipcMain.handle('set-proton-game-value', (event, payload) => h.setGameValue(payload));
    ipcMain.handle('get-proton-games', () => h.listGames());
    return h;
}

module.exports = { createProtonHandlers, registerProtonIpc };
