// @ts-check
'use strict';

// MAIN-side, function-heavy descriptor of the Games panel's emulator sources: the composer. The pure DATA lives in `EMULATOR_REGISTRY`
// of `shared/launcher-registry.js`; whatever is a function and calls the library module lives in ONE FILE PER EMULATOR next to this one,
// `<id>-source.js` (`createSource(lib, kit)` → `EmulatorSourceSpec`, found by the registry id — a new emulator needs no row here).
// This file builds each spec with its per-source `kit`, then fills in what follows from the registry, so a spec never repeats it:
//   loader + romDirArgs        — from `scan` (the worker scan and the ROM visibility check get the SAME roots, lib/launchers/rom-access.js)
//   cover.hasParams / .ensure / .configKey — from `networkCover.keyField`, `ensureCovers`, `derivedRecent` (a launch-time list is kept)
//   recent.fetch (+ the missing covers' download for a `networkCover` source), recent.background (always: stale-while-revalidate)
//   invalidateModuleCache      — the loader's `invalidate` of a `derivedRecent` source (its recent list is read from the same cache)
//   nativePlay's `label`, `label`, `library`
// The consumers read the composed `EmulatorSource` (below). The worker scans come from `lib/scan/scan-sources.js`, the save locations
// live in `lib/saves/save-sources.js`.
// NEW EMULATOR: `npm run new-emulator` (`test/contracts/launcher-tables.test.js` complains if something is missing) —
// docs/dev/launchers/README.md#adding-an-emulator

const { EMULATOR_REGISTRY, launchParamsFor } = require('../../../shared/launcher-registry.js');
const { parseGameKey } = require('../../../shared/game-key.js');
const { romRootDirsFor } = require('../../emu-setup/rom-root.js');
const { recentFromScannedGames, MAX_RECENT } = require('../../recent/recent-games.js');

/**
 * What a `<id>-source.js` returns. Every field optional.
 * @typedef {Object} EmulatorSourceSpec
 * @property {string | ((row: any) => string | null) | null} [platform] the Games panel filter's platform: a shared/facet-vocabulary.js id
 * @property {{ root: () => string, roots?: () => string[], dirs?: () => string[] }} [scan] a worker-scanned ROM-folder source:
 *   the scan's arguments are `[root(), ...roots(), dirs()]` (`dirs` default: the game folder's system folders), the ROM visibility
 *   check's `[root(), dirs()]` (the library's `readGameDirs(configRoot, extraDirs)`)
 * @property {{ load: () => any, invalidate: () => void, async?: boolean }} [loader] a non-scanned source's list (`kit.cachedLoader`)
 * @property {Object} [launch] path form: `gameId(p)`, `args(p)`, `missingReason`; the registry's `idLaunch` sources instead: `idParam`,
 *   `maxLen`, `valid?(id)`, `spec(addedLauncher, id)` → { cmd, args }, `missingReason`, `errorKey`, and for a `freshEnv` one
 *   `envBlocked?(id)` → a reason code ('' = none) to launch WITHOUT the per-game env (`envBlockedFor`)
 * @property {(list: any[], opts: any) => Promise<any>} [ensureCovers] the network cover downloader (a `networkCover` source)
 * @property {(params: any) => string | null} [resolveCover] a recently played / favorite entry's cover from its params (a `networkCover`
 *   source)
 * @property {(params: any) => { playtimeMs: number, lastPlayedAt: number | null } | null} [nativePlay] the emulator's OWN playtime
 *   bookkeeping, for the details view
 * @property {() => any} [recent] the read-time "recently played" (`derivedRecent`, or `nativeRecent`: merged with the launch-time list)
 * @property {Object} [metadata] the game details' metadata provider (lib/games/metadata/game-metadata.js): `{ gametdb: { db, query,
 *   rowKey(row), rowTdbId(row), paramKey(params) } }` | `{ nlib: { titleId(params), rowTitleId(row) } }` | `{ recomp: { entry(params),
 *   cachedImage(url), key(params) } }` | `{ rdb: { system, serial(params), rowSerial(row) } }` | `{ psGameDb: { file(), serial(params),
 *   rowSerial(row) } }`; none → the details show the launcher-side facts only (the filter's genres / players come from it too)
 * @property {(params: any, name: string) => any} [screenshots] the folders the emulator saves ITS OWN screenshots of the game in
 *   (lib/games/metadata/emulator-screenshots.js); none → no screenshot row (nothing is downloaded)
 * @property {(ctx: { log: any }) => void} [onStartup] a one-off startup step
 * @property {{ keepReason: (id: string) => string }} [afterGame] the registry's `outlivesGame` sources: why NOT to close the program now
 *   that this game is over ('' = close it) — lib/launch/launcher-after-game.js
 */

/**
 * The per-source helpers a spec gets (bound to its id).
 * @typedef {Object} EmulatorSourceKit
 * @property {number} MAX_RECENT
 * @property {{ get: (key: string, fallback: any) => any }} config
 * @property {() => string[]} rootDirs the game folder's system folders of this emulator (ES-DE layout, lib/emu-setup/rom-root.js)
 * @property {() => Promise<any[]>} scan this source's worker scan, with the `scan` spec's arguments (the list's cache key — one scan)
 * @property {() => Promise<any[]>} scanRecent the "recently played" of the scanned rows' own `lastPlayedAt` (`playtime.dat` /
 *   `[PlayTime]`, ms), launched with the registry's `launchParams` (`scanRecentFor`)
 * @property {(configRoot: () => string) => { load: () => any, invalidate: () => void }} cachedLoader the library's own TTL-cached
 *   `findInstalledGamesCached(configRoot)` (single-argument — the derived recent runs on the same cache key)
 * @property {(map: Map<string, { seconds: number, lastPlayedAt: number }>, id: string | string[] | null) => ({ playtimeMs: number,
 *   lastPlayedAt: number }) | null} fromPlaytimeMap a `playtime.dat` / `[PlayTime]` map → the details' native row (`id` may be the discs
 *   of a multi-disc game: the seconds summed, the latest session)
 * @property {() => string} activeRpcs3ConfigRoot root of the added RPCS3 (native AppImage / flatpak)
 */

/** @typedef {(lib: any, kit: EmulatorSourceKit) => EmulatorSourceSpec} EmulatorSourceFactory */

// The library module and the spec of every registry emulator, by the naming convention — required lazily, tests may pass fakes.
/** @type {Record<string, () => any>} */
const DEFAULT_LIBS = Object.fromEntries(EMULATOR_REGISTRY.map((e) => [e.id, () => require(`../${e.id}-library.js`)]));
/** @param {string} id @returns {EmulatorSourceFactory} */
const specFactory = (id) => require(`./${id}-source.js`).createSource;

/**
 * The "recently played" of a scanned list whose rows carry the emulator's own `lastPlayedAt`: key `<id>-game-<row id>`, the launch
 * `params` from the registry's `launchParams` (as the Games panel launches the row).
 * @param {string} id @param {any[]} games @param {number} [max]
 */
function scanRecentFor(id, games, max = MAX_RECENT) {
    const entry = EMULATOR_REGISTRY.find((e) => e.id === id);
    return recentFromScannedGames(games, { kind: id, params: (g) => launchParamsFor(entry, g) }, max);
}

/** @type {EmulatorSourceKit['fromPlaytimeMap']} */
function fromPlaytimeMap(map, id) {
    const pts = (Array.isArray(id) ? id : [id]).map((k) => (k ? map.get(k) : null)).filter(Boolean);
    if (!pts.length) return null;
    const seconds = pts.reduce((sum, pt) => sum + pt.seconds, 0);
    return { playtimeMs: seconds * 1000, lastPlayedAt: Math.max(...pts.map((pt) => pt.lastPlayedAt)) };
}

/**
 * @param {Object} ctx
 * @param {Record<string, any>} [ctx.libs] the library modules by id (tests: fakes; default: the real ones)
 * @param {Record<string, any>} ctx.workerScans main's worker-scan TTL caches (the keys of `lib/scan/scan-sources.js` — every ROM-folder-walking source)
 * @param {{ get: (key: string, fallback: any) => any }} ctx.config
 * @param {() => string} ctx.activeRpcs3ConfigRoot root of the added RPCS3 (native AppImage / flatpak)
 * @param {(kind: string) => ((list: any[]) => unknown)} [ctx.coverFetcher] the recently played covers' downloader by
 *   `kind` — resolved LAZILY (recent-covers is built AFTER the descriptor)
 * @returns {Record<string, any>}
 */
function createEmulatorSources(ctx) {
    const { workerScans, config, activeRpcs3ConfigRoot, coverFetcher = () => () => {} } = ctx;
    /** @type {Record<string, any>} */
    const SOURCES = {};
    for (const entry of EMULATOR_REGISTRY) {
        const { id } = entry;
        const lib = (ctx.libs && ctx.libs[id]) || DEFAULT_LIBS[id]();
        /** @type {EmulatorSourceSpec} */
        let spec = {};
        const rootDirs = () => romRootDirsFor(id, config.get('romRoot', ''));
        const scanArgs = () => [spec.scan.root(), ...(spec.scan.roots ? spec.scan.roots() : []), (spec.scan.dirs || rootDirs)()];
        /** @type {EmulatorSourceKit} */
        const kit = {
            MAX_RECENT, config, rootDirs, fromPlaytimeMap, activeRpcs3ConfigRoot,
            scan: () => workerScans[id](...scanArgs()),
            scanRecent: async () => scanRecentFor(id, await kit.scan()),
            cachedLoader: (configRoot) => ({
                load: () => lib.findInstalledGamesCached(configRoot()),
                invalidate: () => lib.findInstalledGamesCached.invalidate(),
            }),
        };
        spec = specFactory(id)(lib, kit);
        SOURCES[id] = composeSource(entry, spec, lib, { kit, scanArgs, workerScans, coverFetcher });
    }
    return SOURCES;
}

/** The consumer-facing source: the spec + what follows from the registry (see the header). */
function composeSource(entry, spec, lib, { kit, scanArgs, workerScans, coverFetcher }) {
    const { id, name } = entry;
    const { scan, resolveCover, recent, nativePlay, ...rest } = spec;
    /** @type {Record<string, any>} */
    const src = { ...rest, label: name || id, library: lib };
    if (scan) {
        // Scan running in a scan child process (lib/scan/scan-pool.js): async, the warmup starts it FIRST.
        src.loader = { load: kit.scan, invalidate: () => workerScans[id].invalidate(), async: true };
        // the flatpak ROM-visibility check (lib/launchers/rom-access.js) — only for a library that reads ROM folders
        if (typeof lib.readGameDirs === 'function') src.romDirArgs = () => { const args = scanArgs(); return [args[0], args[args.length - 1]]; };
    }
    if (nativePlay) src.nativePlay = (p) => { const pt = nativePlay(p); return pt ? { ...pt, label: src.label } : null; };
    if (recent) {
        // Fire-and-forget download of the derived recent list's missing covers, then the list.
        const fetch = entry.networkCover
            ? async () => { const list = await recent(); const dl = coverFetcher(id); if (typeof dl === 'function') dl(list); return list; }
            : recent;
        src.recent = { fetch, background: true };
    }
    if (resolveCover && entry.networkCover) {
        const keyField = entry.networkCover.keyField;
        src.cover = {
            // a list booked at launch time is persisted with its covers (`recentGames.<id>`); a derived one is re-read
            ...(entry.derivedRecent ? {} : { configKey: id }),
            hasParams: (f) => !!(f.params && f.params[keyField]),
            ensure: (list, opts) => spec.ensureCovers(list, opts),
            resolve: (f) => resolveCover(f.params),
        };
    }
    if (entry.derivedRecent && src.loader) src.invalidateModuleCache = () => src.loader.invalidate();
    return src;
}

/**
 * Runs the descriptors' one-time startup steps (`onStartup`, e.g. DuckStation's gamedb check) — each on its own, none awaited, never throws.
 * @param {Record<string, any>} sources @param {(msg: string) => void} log
 */
function runStartupSteps(sources, log) {
    for (const [id, src] of Object.entries(sources)) {
        if (typeof src.onStartup !== 'function') continue;
        Promise.resolve().then(() => src.onStartup({ log }))
            .catch((err) => log(`${src.label || id} startup step error: ${err && err.message ? err.message : err}`));
    }
}

/**
 * Why a game's per-game env (frame generation, MangoHud) is held back at launch — its source's `launch.envBlocked(id)` by the per-game key
 * (`<kind>-game-<id>`); '' = not held back (the get-frame-gen answer, lib/ipc/frame-gen-ipc.js). Never throws.
 * @param {Record<string, any>|null|undefined} sources @param {unknown} key
 */
function envBlockedFor(sources, key) {
    const k = parseGameKey(key);
    const launch = k && sources && sources[k.source] ? sources[k.source].launch : null;
    if (!launch || typeof launch.envBlocked !== 'function') return '';
    try { return String(launch.envBlocked(k.id) || ''); } catch (err) { return ''; }
}

module.exports = { createEmulatorSources, runStartupSteps, envBlockedFor, scanRecentFor, DEFAULT_LIBS };
