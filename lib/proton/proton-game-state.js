// @ts-check
'use strict';

// A game's Proton state: which client owns its key (the `CLIENTS` table: Heroic, Steam), what the client itself runs it with (runner, its
// own env, the Steam wrapper), and the resolved switch / value rows from that + our stored choices. The IPC around it:
// lib/ipc/proton-ipc.js. Background: docs/dev/proton.md

const { resolveProtonSwitches, resolveProtonValues, readsProtonSwitches } = require('./proton-switches.js');
const { heroicAppNameOf } = require('./heroic-proton-config.js');
const { steamAppIdOf } = require('../../shared/game-key.js');

/**
 * What the client itself does for the run (its env wins over ours); `wrapped: false` = a Steam game whose launch option lacks the wrapper.
 * @typedef {{ runner: { type: string, name: string, installed?: boolean }|null, env: Record<string, string>, wrapped?: boolean }} ClientRunConfig
 */

/**
 * @param {Object} deps
 * @param {ReturnType<typeof import('./proton-store.js').createProtonStore>} deps.store
 * @param {(appName: string) => ClientRunConfig} deps.readHeroicConfig lib/proton/heroic-proton-config.js
 * @param {(appid: string) => ClientRunConfig} deps.readSteamConfig lib/proton/steam-proton-config.js
 * @param {{ warn: (msg: string) => void }} deps.log
 */
function createProtonGameState({ store, readHeroicConfig, readSteamConfig, log }) {
    // `idOf(key)` = the client's own id of the game (`null` = not its game), `read(id)` = its run config.
    /** @type {Array<{ id: string, label: string, idOf: (key: unknown) => string|null, read: (id: string) => ClientRunConfig }>} */
    const CLIENTS = [
        { id: 'heroic', label: 'Heroic', idOf: heroicAppNameOf, read: (id) => readHeroicConfig(id) },
        { id: 'steam', label: 'Steam', idOf: steamAppIdOf, read: (id) => readSteamConfig(id) },
    ];

    /** @param {unknown} key → the owning client + its id of the game, `null` = no client's game */
    function clientOf(key) {
        for (const c of CLIENTS) {
            const id = c.idOf(key);
            if (id) return { client: c, id };
        }
        return null;
    }

    /** @param {unknown} key → `null` = not a game of a client; a config read error = no runner (logged) */
    function gameState(key) {
        const found = clientOf(key);
        if (!found) return null;
        const { client, id } = found;
        /** @type {ClientRunConfig} */
        let cfg;
        try {
            cfg = client.read(id);
        } catch (err) {
            log.warn(`[proton] ${client.label} config read failed (${id}): ${err.message}`);
            cfg = { runner: null, env: {} };
        }
        const proton = !!(cfg.runner && cfg.runner.type === 'proton');
        const runnerMissing = !!(proton && cfg.runner.installed === false);
        const switches = resolveProtonSwitches(store.defaults(), store.gameOverrides(key), cfg.env);
        return {
            client: client.id,
            proton,
            runner: cfg.runner ? cfg.runner.name : '',
            runnerMissing,
            wrapped: cfg.wrapped !== false,
            readsSwitches: proton && !runnerMissing && readsProtonSwitches(cfg.runner.name),
            switches,
            values: resolveProtonValues(store.gameValues(key), switches, cfg.env),
        };
    }

    return { clientOf, gameState };
}

module.exports = { createProtonGameState };
