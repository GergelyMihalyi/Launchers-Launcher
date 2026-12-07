// @ts-check
'use strict';

// The RetroArch lists of the Games panel (the per-system summary, one system's ROMs, the full set of the ALL view, their lazy covers) — with
// the duplicate collapse applied on the way out: the copies of the same ROM always become one entry, the variants of a title (region /
// revision / beta …) one representative + `variants` while the `retroOneVariant` preference is on (lib/launchers/shared/rom-variants.js).
// The scans themselves stay raw and TTL-cached (lib/launchers/retroarch-library.js, the `retroAll` worker scan); the collapse reads the
// user's choices fresh on every call (a pinned variant is the representative), memoized per scan result. Called by lib/ipc/games-ipc.js
// (which keeps the channels and `GAME_LOADERS`). Background: docs/dev/launchers/retroarch.md#duplicates-and-variants

const { collapseSameLabel, groupRomVariants } = require('../launchers/shared/rom-variants.js');
const { applyCoverOverrides } = require('../launchers/shared/cover-override.js');
const { requireDeps } = require('../ipc/require-deps.js');
const { parseRetroarchEntryKey, retroarchRomPathOf } = require('../../shared/game-key.js');
const { PER_GAME_KEYS } = require('../config/per-game-map.js');

// The per-ROM settings keyed by `retroarch-rom:<path>` (renderer games-panel-game-features.js `gameOptionsKey`) — the copy carrying one stays.
const PER_ROM_CONFIG_KEYS = PER_GAME_KEYS.filter((r) => r.retroarchRom).map((r) => r.key);

const NAME_COLLATOR = new Intl.Collator('hu', { numeric: true, sensitivity: 'base' });

/**
 * What the user picked: the pinned / collected RetroArch labels per system (the representative of their group) + the ROM paths carrying a
 * per-ROM setting (the copy that stays). `sig` changes whenever any of them does (the memo key). Pure.
 * @param {{ get: (key: string, def?: any) => any }} config
 */
function retroPreferences(config) {
    /** @type {Map<string, Set<string>>} */
    const labels = new Map();
    const keys = [];
    const entries = [
        ...asArray(config.get('favoriteGames', [])),
        ...asArray(config.get('gameCollections', [])).flatMap((c) => asArray(c && c.games)),
    ];
    for (const e of entries) {
        const ra = e ? parseRetroarchEntryKey(e.key) : null;
        if (!ra) continue;
        if (!labels.has(ra.system)) labels.set(ra.system, new Set());
        labels.get(ra.system).add(ra.label);
        keys.push(e.key);
    }
    const paths = new Set();
    for (const cfgKey of PER_ROM_CONFIG_KEYS) {
        const map = config.get(cfgKey, {});
        if (!map || typeof map !== 'object') continue;
        for (const k of Object.keys(map)) {
            const romPath = retroarchRomPathOf(k);
            if (!romPath) continue;
            paths.add(romPath);
            keys.push(k);
        }
    }
    return { labels, paths, sig: keys.sort().join('\n') };
}

function asArray(v) {
    return Array.isArray(v) ? v : [];
}

/**
 * @param {Object} deps
 * @param {{ get: (key: string, def?: any) => any }} deps.config
 * @param {{ getCoverDownload: () => boolean, getRetroOneVariant: () => boolean }} deps.prefs
 * @param {(msg: string) => void} deps.log
 * @param {(label: string, fn: () => any) => Promise<{ ok: boolean, items: any[] }>} deps.safeList
 * @param {(url: string, dest: string) => Promise<boolean>} deps.downloadFile
 * @param {() => any} deps.loadSystems the `GAME_LOADERS.retroSystems` thunk (already counts by the preference)
 * @param {() => Promise<any>} deps.loadAll the `GAME_LOADERS.retroAll` thunk (worker scan, `[{ system, games }]`)
 * @param {(root: string, system: string) => any[]} deps.findGamesForSystem the TTL-cached one-system list
 * @param {() => string} deps.retroarchConfigRoot
 * @param {Function} deps.ensureRetroarchThumbnails
 * @param {number} deps.maxCoverIds the shared cap of one lazy cover batch
 */
function createRetroarchLists(deps) {
    const {
        config, prefs, log, safeList, downloadFile, loadSystems, loadAll, findGamesForSystem, retroarchConfigRoot,
        ensureRetroarchThumbnails, maxCoverIds,
    } = deps;
    requireDeps(deps, [
        'config', 'prefs', 'log', 'safeList', 'downloadFile', 'loadSystems', 'loadAll', 'findGamesForSystem', 'retroarchConfigRoot',
        'ensureRetroarchThumbnails', 'maxCoverIds',
    ], 'createRetroarchLists');

    // scan result (the TTL-cached array) → { key, shown } — a reopened panel does not regroup ~10,000 ROMs.
    const memo = new WeakMap();

    // One system's raw list → the shown entries (+ the manual cover override, on a copy — not memoized, it may change any time).
    function collapse(system, games, grouped, pref) {
        if (!Array.isArray(games)) return games;
        const key = `${grouped}\n${pref.sig}`;
        let hit = memo.get(games);
        if (!hit || hit.key !== key) {
            const once = collapseSameLabel(games, { preferPaths: pref.paths });
            hit = { key, shown: grouped ? groupRomVariants(once, { preferLabels: pref.labels.get(system) || null }) : once };
            memo.set(games, hit);
        }
        return applyCoverOverrides(hit.shown, (g) => ({ source: `retroarch/${system}`, id: g.label }));
    }

    // The ~15,700-item RetroArch ROM set cannot be navigated by controller in one piece — hence only a per-system summary here;
    // `listRetroarchGames` returns the full list of ONE chosen system (requested when the Games panel enters a system).
    function listRetroarchSystems() {
        return safeList('RetroArch system list error', loadSystems);
    }

    function listRetroarchGames(system) {
        return safeList(`RetroArch games list error (${system})`, () => {
            const grouped = prefs.getRetroOneVariant();
            const out = collapse(system, findGamesForSystem(retroarchConfigRoot(), system), grouped, retroPreferences(config));
            // a pinned variant may be the representative — back to name order (the scan sorted the raw list)
            return grouped && Array.isArray(out) ? [...out].sort((a, b) => NAME_COLLATOR.compare(String(a.label), String(b.label))) : out;
        });
    }

    // The FULL RetroArch ROM set to merge into the "ALL" view, grouped by system — the renderer requests it in the BACKGROUND after opening
    // the panel; the actual display is windowed (and sorted there).
    function listRetroarchAllGames() {
        return safeList('RetroArch full games list error', async () => {
            const groups = await loadAll();
            if (!Array.isArray(groups)) return groups;
            const grouped = prefs.getRetroOneVariant();
            const pref = retroPreferences(config);
            return groups.map((grp) => {
                const games = collapse(grp.system, grp.games, grouped, pref);
                return games === grp.games ? grp : { ...grp, games };
            });
        });
    }

    // Lazy cover download of the "Games → RetroArch → <system>" cover grid — the renderer only sends a small batch windowed around the focus
    // (`labels`) — one RetroArch system may hold 5000+ ROMs, downloading every missing cover at once would be unacceptable. Respects the
    // `coverDownload` switch and builds on the existing `ensureRecentThumbnails()`.
    function ensureRetroarchGameCovers(payload) {
        return safeList('RetroArch cover refresh error', async () => {
            if (!prefs.getCoverDownload()) return [];
            const system = payload && payload.system;
            const labels = Array.isArray(payload && payload.labels) ? payload.labels.slice(0, maxCoverIds) : [];
            if (!system || !labels.length) return [];
            // the ROM path gives the file name the picture may be listed under (the TTL-cached list the panel just showed)
            const pathOf = new Map();
            for (const g of findGamesForSystem(retroarchConfigRoot(), system) || []) if (!pathOf.has(g.label)) pathOf.set(g.label, g.path);
            const entries = labels.map((label) => ({ name: label, cover: null, params: { system, path: pathOf.get(label) } }));
            await ensureRetroarchThumbnails(retroarchConfigRoot(), entries, { download: downloadFile, log });
            return entries.filter((e) => e.cover).map((e) => ({ label: e.name, cover: e.cover }));
        });
    }

    return { listRetroarchSystems, listRetroarchGames, listRetroarchAllGames, ensureRetroarchGameCovers };
}

module.exports = { createRetroarchLists, retroPreferences };
