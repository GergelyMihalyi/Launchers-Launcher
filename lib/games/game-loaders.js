// @ts-check
'use strict';

// The Games panel's source table — `GAME_LOADERS`, one `load` / `invalidate` thunk pair per source — and the warmup that runs it in
// cost order. The SINGLE place of the panel's sources: the `list-*` handlers (lib/ipc/games-ipc.js), the RetroArch / emulator list bodies,
// the game details and the warmup all call the same `load` thunk (the `createTtlCache` key is the JSON of the arguments — a separately
// built argument list would leave a cold cache). New source: 1 row in `GAME_LOADERS` + 1 in `GAME_WARMUP_ORDER`.
// Background: docs/dev/games-panel.md#data-flow-and-the-single-source-table

const { createGamesWarmup, warmupSourcesForAppId } = require('./games-warmup.js');
const customRoms = require('../launchers/custom-roms-library.js');
const { requireDeps } = require('../ipc/require-deps.js');
const { GAMES_WARMUP_BUSY_RETRY_MS } = require('../timings.js');

/**
 * @param {Object} deps
 * @param {Object} deps.config
 * @param {(msg: string) => void} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {Object} deps.prefs
 * @param {Object} deps.findInstalledSteamGames the `.invalidate()`-able TTL-cached Steam finder
 * @param {() => string} deps.defaultSteamRoot
 * @param {Object} deps.findInstalledHeroicGames
 * @param {() => string} deps.heroicConfigRoot
 * @param {Object} deps.lutrisLibrary
 * @param {Object} deps.findRetroarchSystemCounts
 * @param {Object} deps.findRetroarchGamesForSystem
 * @param {() => string} deps.retroarchConfigRoot
 * @param {Record<string, any>} deps.emulatorSources main-side descriptor of the registry emulators
 *   (lib/launchers/emulator-sources/ — its `loader` is the emulator's row here)
 * @param {Object} deps.recentGamesMerge source of `lutrisLauncherEntry`
 * @param {Record<string, any>} deps.workerScans main-side, `.invalidate()`-able TTL caches of the heavy
 *   scan-child-process scans — `retroAll` and `custom` here; the emulators' are in the descriptor
 * @param {() => boolean} [deps.isGameActive] a game is starting / running — a scheduled warmup waits for its end
 */
function createGameLoaders(deps) {
    const {
        config, log, sendToRenderer, prefs,
        findInstalledSteamGames, defaultSteamRoot,
        findInstalledHeroicGames, heroicConfigRoot,
        lutrisLibrary,
        findRetroarchSystemCounts, findRetroarchGamesForSystem, retroarchConfigRoot,
        emulatorSources, recentGamesMerge, workerScans, isGameActive = () => false,
    } = deps;
    requireDeps(deps, ['config', 'log', 'sendToRenderer', 'prefs', 'findInstalledSteamGames', 'defaultSteamRoot', 'findInstalledHeroicGames',
        'heroicConfigRoot', 'lutrisLibrary', 'findRetroarchSystemCounts', 'findRetroarchGamesForSystem', 'retroarchConfigRoot',
        'emulatorSources', 'recentGamesMerge', 'workerScans'], 'createGameLoaders');

    // Source running in a scan child process (see lib/scan/scan-pool.js): async, does not block the main
    // process — the warmup starts it FIRST as an `async` step, in parallel with the synchronous steps.
    function workerLoader(key, ...argFns) {
        return {
            load: () => workerScans[key](...argFns.map((f) => f())),
            invalidate: () => workerScans[key].invalidate(),
            async: true,
        };
    }

    const GAME_LOADERS = {
        steam: { load: () => findInstalledSteamGames(defaultSteamRoot()), invalidate: () => findInstalledSteamGames.invalidate() },
        heroic: { load: () => findInstalledHeroicGames(heroicConfigRoot()), invalidate: () => findInstalledHeroicGames.invalidate() },
        lutris: {
            load: () => lutrisLibrary.findInstalledGamesCached(recentGamesMerge.lutrisLauncherEntry()),
            invalidate: () => lutrisLibrary.findInstalledGamesCached.invalidate(),
            async: true, // CLI call (~0.7 s), does not block the main process
        },
        // The panel uses both cached RetroArch calls (per-system summary AND the full ROM set of "ALL"); the
        // per-system list (`findGamesForSystemCached`) only takes part in the return invalidation, warming it is
        // not worth it (needed when entering a system).
        retroSystems: {
            // counted like the lists show it (lib/games/retroarch-lists.js) — the preference is part of the cache key
            load: () => findRetroarchSystemCounts(retroarchConfigRoot(), { grouped: prefs.getRetroOneVariant() }),
            invalidate: () => {
                findRetroarchSystemCounts.invalidate();
                findRetroarchGamesForSystem.invalidate();
            },
        },
        retroAll: workerLoader('retroAll', retroarchConfigRoot),
        // Lists of the registry emulators from the descriptor (lib/launchers/emulator-sources/).
        ...Object.fromEntries(Object.entries(emulatorSources).map(([id, src]) => [id, src.loader])),
        // The custom ROM-folder sources (lib/launchers/custom-roms-library.js) — the config JSON is the cache key, so a source change
        // gives a fresh scan by itself.
        custom: workerLoader('custom', () => customRoms.readCustomGameSources(config)),
    };

    // Warmup (see `lib/games/games-warmup.js`): cheapest to most expensive. The `async` steps (Lutris CLI + the
    // worker scans: the sources of `lib/scan/scan-sources.js`) start FIRST and enter the worker queue in this
    // order — melonDS (up to 13 s cold on NFS) is last.
    const GAME_WARMUP_ORDER = [
        'lutris', 'rpcs3', 'recomplauncher', 'steam', 'retroSystems', 'cemu', 'dolphin', 'pcsx2', 'retroAll',
        'heroic', 'duckstation', 'ryujinx', 'ppsspp', 'custom', 'melonds',
    ];
    const gamesWarmup = createGamesWarmup({
        steps: GAME_WARMUP_ORDER.map((id) => ({
            id, run: GAME_LOADERS[id].load, invalidate: GAME_LOADERS[id].invalidate, async: !!GAME_LOADERS[id].async,
        })),
        log,
        onState: (state) => sendToRenderer('games-warmup-state', state),
    });

    // Runs delayed (the first paint / card render must not compete with the scans); `run` never throws, the
    // `.catch` is only a safety net. The caller (window creation + `invalidateRecent`) supplies `delayMs`
    // (startup vs. return delay). `onDone` (optional): at the end of the warmup — the startup timeline
    // (lib/startup/startup-timeline.js). Due while a game is starting / running, it waits for the game's end.
    function scheduleGamesWarmup(reason, opts, delayMs, onDone) {
        const timer = setTimeout(() => {
            if (isGameActive()) { scheduleGamesWarmup(reason, opts, GAMES_WARMUP_BUSY_RETRY_MS, onDone); return; }
            gamesWarmup.run(reason, opts)
                .catch((err) => log(`[warmup] ${reason}: ${err.message}`))
                .then(() => { if (onDone) onDone(); });
        }, delayMs);
        if (timer.unref) timer.unref();
    }

    // The Games panel's manual "Refresh" (Start/Options): clears and rescans EVERY source's cache — so a ROM
    // copied in / a game installed while playing shows up without a launcher restart or waiting for the
    // 10-minute TTL. The warmup never throws; if one is running, the request schedules an extra round and the
    // returned Promise resolves with it.
    async function refreshGames() {
        await gamesWarmup.run('manual', { invalidate: true });
        return { ok: true };
    }

    return {
        loaders: GAME_LOADERS,
        // ALWAYS a Promise: a module's own cached loader (`cachedLoader` — RecompLauncher) returns its list synchronously, and the
        // metadata refresh chains `.catch` on the result — the RPCS3 GameTDB index was never built ("loadRows(...).catch is not a
        // function", 2026-12-03).
        loadGames: async (id) => GAME_LOADERS[id].load(),
        invalidateGameSource: (id) => GAME_LOADERS[id].invalidate(),
        scheduleGamesWarmup,
        getGamesWarmupState: () => gamesWarmup.getState(),
        refreshGames,
        warmupSourcesForAppId: (appId) => warmupSourcesForAppId(appId, Object.keys(GAME_LOADERS)),
    };
}

module.exports = { createGameLoaders };
