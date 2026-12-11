// @ts-check
'use strict';

// The launch-time additions of a game, built into its spawn command: the user's saved launch options (lib/launch/launch-options.js — only
// path-based launches) + the generated env of the per-game features (`envProviders`: frame generation lib/ipc/frame-gen-ipc.js, MangoHud lib/ipc/mangohud-ipc.js
// — each `launchEnv(key)`). The user's explicit env wins over the generated one. Flatpak: env as `--env=` (`applyLaunchOptions`).
// Background: docs/dev/launching.md#per-game-launch-options

const { parseLaunchOptions, applyLaunchOptions } = require('./launch-options.js');
const { withZinkFpsLimit } = require('../frame-gen/zink-fps-limit.js');
const { EMULATOR_REGISTRY } = require('../../shared/launcher-registry.js');

/** The launchers of PC games (not emulators): the status view says "for games running on Vulkan / DXVK" instead of naming a renderer.
 * Heroic's and Steam's games also get the base-FPS cap (`fpsCapEnv`, DXVK — a native Vulkan recomp does not read it); Steam's get the env
 * through the launch-option wrapper (lib/ipc/steam-env-ipc.js). Mirror (with the cap split off): renderer/games-panel/games-panel-frame-gen.js. */
const PC_GAME_LAUNCHERS = Object.freeze(['heroic', 'steam', 'recomplauncher']);

/**
 * The launchers whose games can get the env-only per-game features (frame generation, the MangoHud overlay): the path-based registry
 * emulators (not the `idLaunch` ones, except a `freshEnv` one — RecompLauncher: a fresh process of it passes its env on to the game),
 * RetroArch, Heroic, Steam, and the launchers with a custom ROM source. Pure.
 * @param {Array<{ id: string, name?: string, cmd?: string, args?: string[] }>} launchers
 * @param {Array<{ launcherId: string }>} customSources
 */
function envFeatureLaunchers(launchers, customSources) {
    const ids = new Set(['retroarch', ...PC_GAME_LAUNCHERS, ...EMULATOR_REGISTRY.filter((e) => !e.idLaunch || e.freshEnv).map((e) => e.id)]);
    for (const s of customSources || []) if (s && s.launcherId) ids.add(s.launcherId);
    return (launchers || []).filter((l) => l && ids.has(l.id));
}

/**
 * The generated env of a game: the features' envs merged in order, then a Zink game's FPS cap moved to MangoHud
 * (lib/frame-gen/zink-fps-limit.js) — one rule for the launch and the Steam wrapper's env file (lib/ipc/steam-env-ipc.js).
 * @param {string} key @param {Array<Record<string, string>>} envs @param {(msg: string) => void} log @param {boolean} [quiet] no log line
 * @param {{ clientOverlay?: boolean }} [opts] the client runs MangoHud itself (lib/frame-gen/zink-fps-limit.js)
 * @returns {Record<string, string>}
 */
function mergeGameEnv(key, envs, log, quiet = false, opts = {}) {
    const zink = withZinkFpsLimit(Object.assign({}, ...envs), opts);
    if (zink.fpsLimit && !quiet) log(`[frame-gen] ${key}: Zink — FPS cap through MangoHud (fps_limit=${zink.fpsLimit})`);
    return zink.env;
}

/**
 * @param {Object} deps
 * @param {(key: string) => string} deps.getLaunchOption the saved option text of a game (`gameLaunchOptions`)
 * @param {Array<(key: string) => Record<string, string>>} deps.envProviders the generated env of a game per feature (empty = off), in order
 * @param {(msg: string) => void} deps.log
 */
function createGameLaunchEnv({ getLaunchOption, envProviders, log }) {
    /**
     * Unparseable option text (hand-edited config) → the options are skipped with a log line, the launch continues.
     * @param {string} key the per-game key (`<kind>-game-<id>`, `retroarch-rom:<path>`, `custom-game-<id>`)
     * @param {{ cmd: string, args: string[] }} spec @param {string|null} romPath
     * @param {{ userOptions?: boolean, extraEnv?: Record<string, string> }} [more] `userOptions: false` = only the generated env (a
     *   launch through another launcher, e.g. Heroic: its arguments are not the game's); `extraEnv` = more generated env (async ones)
     * @returns {{ cmd: string, args: string[], extra?: { env: Record<string, string> }, generated: boolean }} `extra` = the 5th parameter
     *   of spawnGame; `generated` = a feature added env
     */
    return function withLaunchOptions(key, spec, romPath, more = {}) {
        const text = more.userOptions === false ? '' : getLaunchOption(key);
        let opts = { env: {}, args: [] };
        if (text) {
            const parsed = parseLaunchOptions(text);
            if (parsed.ok) {
                opts = { env: parsed.env, args: parsed.args };
                log(`Launch options (${key}): ${Object.keys(parsed.env).length} env, ${parsed.args.length} arguments`);
            } else {
                log(`Launch options skipped (${key}): ${parsed.error}`);
            }
        }
        const generatedEnv = mergeGameEnv(key, [...envProviders.map((fn) => fn(key)), more.extraEnv || {}], log);
        const generated = Object.keys(generatedEnv).length > 0;
        const env = { ...generatedEnv, ...opts.env };
        if (!Object.keys(env).length && !opts.args.length) return { cmd: spec.cmd, args: spec.args, generated };
        const applied = applyLaunchOptions(spec.cmd, spec.args, romPath, { env, args: opts.args });
        return { cmd: applied.cmd, args: applied.args, extra: Object.keys(applied.env).length ? { env: applied.env } : undefined, generated };
    };
}

module.exports = { createGameLaunchEnv, envFeatureLaunchers, mergeGameEnv, PC_GAME_LAUNCHERS };
