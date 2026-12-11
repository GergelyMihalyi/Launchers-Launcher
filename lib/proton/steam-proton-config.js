// @ts-check
'use strict';

// What Steam itself does for a game's Proton run, read (never written) from its own config (lib/launchers/steam-config.js): the Proton
// tool (`CompatToolMapping`) and the env the game's launch option sets itself (`PROTON_ENABLE_HDR=1 … %command%` — it wins over ours,
// the wrapper never overrides a set variable), plus whether the launch option runs the env wrapper (without it nothing of ours reaches
// the game). The Heroic counterpart: heroic-proton-config.js. Background: docs/dev/proton.md#steam-games

const { defaultSteamRoot } = require('../launchers/steam-library.js');
const { createSteamConfigReader, steamCompatToolOf } = require('../launchers/steam-config.js');
const { launchOptionEnv, launchOptionHasWrapper } = require('../steam-env/steam-launch-option.js');

const readSteamConfig = createSteamConfigReader();

/**
 * Sync (two Steam config files, re-read only when they change).
 * @param {string} appid @param {string} [steamRoot] (tests)
 * @returns {{ runner: { type: string, name: string, installed: boolean }|null, env: Record<string, string>, wrapped: boolean }}
 *   `runner: null` = not a Proton game; `name: ''` = Steam's own default Proton
 */
function readSteamProtonConfig(appid, steamRoot = defaultSteamRoot()) {
    const cfg = readSteamConfig(steamRoot);
    const tool = steamCompatToolOf(steamRoot, appid, cfg.compatTools);
    const option = cfg.launchOptions[appid] || '';
    return {
        runner: tool ? { type: 'proton', name: tool.name, installed: tool.installed } : null,
        env: launchOptionEnv(option),
        wrapped: launchOptionHasWrapper(option),
    };
}

/** The appids whose launch option runs the env wrapper. @param {string} [steamRoot] (tests) @param {(root: string) => { launchOptions: Record<string, string> }} [read] */
function listWrappedSteamAppIds(steamRoot = defaultSteamRoot(), read = readSteamConfig) {
    const { launchOptions } = read(steamRoot);
    return Object.keys(launchOptions).filter((appid) => launchOptionHasWrapper(launchOptions[appid]));
}

module.exports = { readSteamProtonConfig, listWrappedSteamAppIds, readSteamConfig };
