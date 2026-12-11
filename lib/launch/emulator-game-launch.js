// @ts-check
'use strict';

// The game launch of the registry emulators (`launch-game` { kind: <id>, ...params } → { source, ...params }, lib/ipc/launch-ipc.js), driven by the
// descriptor's `launch` field (lib/launchers/emulator-sources/) — the path form, or the id form of the registry's `idLaunch` sources.
// No per-source branch: a new emulator is a descriptor row. Background: docs/dev/launching.md "Launch handlers and argument builders"

/** @typedef {import('../types.js').Launcher} Launcher */

const { variantExecSpec, emulatorRecentMeta, withName } = require('./launch-specs.js');
const { EMULATOR_REGISTRY } = require('../../shared/launcher-registry.js');
const { str, PATH_MAX } = require('../validate.js');
const { gameKey } = require('../../shared/game-key.js');

/**
 * @param {Object} deps
 * @param {(id: string) => (Launcher|undefined)} deps.findLauncher   the ADDED launcher of that id
 * @param {(launch: import('../types.js').GameLaunch) => unknown} deps.spawnGame
 * @param {import('../types.js').Logger} deps.log
 * @param {Record<string, any>} deps.emulatorSources   descriptor of the registry emulators (lib/launchers/emulator-sources/)
 * @param {ReturnType<typeof import('./launch-gates.js').createLaunchGates>} deps.gates
 * @param {ReturnType<typeof import('./game-launch-env.js').createGameLaunchEnv>} deps.withLaunchOptions
 */
function createEmulatorGameLaunch(deps) {
    const { findLauncher, spawnGame, log, emulatorSources, gates, withLaunchOptions } = deps;
    const { rejectLaunch, rejectIfMissing, whenEmulatorReady, freshLauncherReady } = gates;

    // SHARED launch of the id-based sources (the registry's `idLaunch`: RPCS3 title ID, RecompLauncher recomp id) — by the descriptor's
    // `launch` { idParam, maxLen, valid?, spec(launcher, id), missingReason, errorKey }: the program resolves the id itself, the spawn
    // follows the ADDED launcher's variant (native AppImage OR flatpak). No `meta`: their "recently played" is derived from the program's
    // own data at read time; no launch options (path-based). A `freshEnv` source gets the generated env (frame generation, MangoHud) on the
    // program's process — checked against a running instance even when this game generates none (its frame generation must match) —
    // unless its descriptor holds it back (`launch.envBlocked(id)`: RecompLauncher will ask for the game's setup first).
    async function launchIdEmulatorGame(entry, launch, payload) {
        const kind = entry.id;
        const req = payload || {};
        const id = str(req[launch.idParam], launch.maxLen);
        if (!id || (launch.valid && !launch.valid(id))) {
            rejectLaunch(`${kind}-game`, launch.missingReason, launch.errorKey);
            return;
        }
        const key = gameKey(kind, id);
        const launcher = findLauncher(kind);
        const spec = launch.spec(launcher, id);
        if (!entry.freshEnv) {
            spawnGame({ appId: key, cmd: spec.cmd, args: spec.args, extra: withName(undefined, req) });
            return;
        }
        const blocked = launch.envBlocked ? launch.envBlocked(id) : '';
        if (blocked) log(`Launch (${key}): without its per-game env (frame generation, MangoHud), reason: ${blocked}`);
        const run = blocked
            ? { cmd: spec.cmd, args: spec.args, extra: undefined, generated: false }
            : withLaunchOptions(key, spec, null, { userOptions: false });
        if (launcher && !(await freshLauncherReady(launcher, key, id, req, run, { exactFrameGen: true }))) return;
        spawnGame({ appId: key, cmd: run.cmd, args: run.args, extra: withName(run.extra, req) });
    }

    // SHARED launch of the path-based emulators — by the descriptor's `launch` field (lib/launchers/emulator-sources/):
    // `path` is required → the stable id via `launch.gameId` (the SAME library helper as when building the list, so a
    // favorite / recently played entry WITHOUT an `id` can be relaunched too) → `spawnGame`.
    async function launchPathEmulatorGame(entry, launch, payload) {
        const kind = entry.id;
        const req = payload || {};
        if (!str(req.path, PATH_MAX)) {
            rejectLaunch(`${kind}-game`, launch.missingReason, `err.${kind}MissingPath`);
            return;
        }
        if (await rejectIfMissing(`${kind}-game`, req.path)) return;
        const id = launch.gameId(req);
        const flatpakArgs = launch.args(req);
        const exec = variantExecSpec(findLauncher(kind), flatpakArgs);
        const meta = emulatorRecentMeta(entry, id, req);
        const key = gameKey(kind, id);
        const run = withLaunchOptions(key, exec, req.path);
        return whenEmulatorReady(kind, () => spawnGame({ appId: key, cmd: run.cmd, args: run.args, meta, extra: withName(run.extra, req) }));
    }

    // A registry emulator's game ({ source, ...params } — `launch-game`'s kind is the source): `source` is whitelisted against the registry
    // emulators, the descriptor's `launch` field launches (id form for the `idLaunch` ones, path form for the rest). Unknown
    // source → `app-error`, no spawn.
    function launchEmulatorGame(payload) {
        const req = payload || {};
        const source = req.source;
        const entry = typeof source === 'string' ? EMULATOR_REGISTRY.find((e) => e.id === source) : null;
        const launch = entry && emulatorSources[source] && emulatorSources[source].launch;
        if (!launch) {
            rejectLaunch('emulator-game', `Unknown emulator source: ${JSON.stringify(source)}`, 'err.unknownGameSource');
            return;
        }
        if (entry.idLaunch) return launchIdEmulatorGame(entry, launch, req).catch((err) => log(`${entry.name} launch error: ${err.message}`));
        return launchPathEmulatorGame(entry, launch, req);
    }

    return { launchEmulatorGame };
}

module.exports = { createEmulatorGameLaunch };
