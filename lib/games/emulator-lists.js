// @ts-check
'use strict';

// The registry emulators' lists of the Games panel: `list-emulator-games` { source } (the root list, with the manual cover overrides) and
// `ensure-emulator-covers` { source, ids } (the lazy network covers of the focused rows) — `source` whitelisted against the registry.
// Called by lib/ipc/games-ipc.js (which keeps the channels; `GAME_LOADERS`, the single source table of lib/games/game-loaders.js, is handed in
// as `loaders`).
// Background: docs/dev/games-panel.md#covers

const { EMULATOR_REGISTRY } = require('../../shared/launcher-registry.js');
const { applyCoverOverrides } = require('../launchers/shared/cover-override.js');
const { requireDeps } = require('../ipc/require-deps.js');

// The id field of the emulator rows (`titleId` for RPCS3, `id` for the rest) — from the registry.
const EMULATOR_ID_FIELD = Object.fromEntries(EMULATOR_REGISTRY.map((e) => [e.id, e.idField]));

/**
 * @param {Object} deps
 * @param {Record<string, { load: () => any, invalidate: () => void }>} deps.loaders   `GAME_LOADERS` of lib/games/game-loaders.js
 * @param {Record<string, any>} deps.emulatorSources   main-side descriptor of the registry emulators (its `ensureCovers`)
 * @param {(label: string, fn: () => Promise<any>) => Promise<{ok: boolean, items: any[]}>} deps.safeList
 * @param {{ getCoverDownload: () => boolean }} deps.prefs
 * @param {(url: string, dest: string) => Promise<boolean>} deps.downloadFile
 * @param {(msg: string) => void} deps.log
 * @param {number} deps.maxCoverIds   the most ids one cover request may ask for
 */
function createEmulatorLists(deps) {
    const { loaders, emulatorSources, safeList, prefs, downloadFile, log, maxCoverIds } = deps;
    requireDeps(deps, ['loaders', 'emulatorSources', 'safeList', 'prefs', 'downloadFile', 'log', 'maxCoverIds'], 'createEmulatorLists');

    // The Ryujinx/PCSX2/Cemu/RPCS3/PPSSPP/Dolphin/DuckStation root lists of the Games panel all have the SAME
    // shape: ONE aggregated row, entering it gives the full browsable list — `safeList(label, GAME_LOADERS.x.load)`.
    // The manual cover override runs on a COPY of the TTL-cached list (the cache stays untouched).
    function gameListHandler(label, loader, sourceId) {
        const idField = EMULATOR_ID_FIELD[sourceId];
        return () => safeList(label, async () => applyCoverOverrides(
            await loader.load(), (g) => ({ source: sourceId, id: g[idField] }),
        ));
    }

    // Network-downloaded covers of the Ryujinx/PCSX2/Dolphin/DuckStation root grids — the same focus-windowed /
    // debounced / session-deduped `{ids}` pattern as RetroArch. The DATA part of the descriptor (which source
    // downloads, key field, whether the name is needed) comes from the shared launcher registry; only the
    // descriptor's (lib/launchers/emulator-sources/) `ensureCovers` is attached here.
    // `buildNetworkCoverHandler` NARROWS the (TTL-cached) `GAME_LOADERS[x].load()` list to the `{ids}` sent by the renderer, and only
    // runs the launcher's own `ensure*Covers()` on the rows still missing a cover.
    const NETWORK_COVER_SOURCES = Object.fromEntries(EMULATOR_REGISTRY
        .filter((e) => e.networkCover)
        .map((e) => [e.id, {
            loaderKey: e.id,
            keyField: e.networkCover.keyField,
            withName: !!e.networkCover.withName,
            label: e.name,
            ensureCovers: emulatorSources[e.id] && emulatorSources[e.id].ensureCovers,
        }]));
    function buildNetworkCoverHandler(cfg) {
        return (payload) => safeList(`${cfg.label} cover refresh error`, async () => {
            if (!prefs.getCoverDownload()) return [];
            const ids = new Set(Array.isArray(payload && payload.ids) ? payload.ids.slice(0, maxCoverIds) : []);
            if (!ids.size) return [];
            const list = await loaders[cfg.loaderKey].load();
            const missing = list.filter((g) => ids.has(g.id) && !g.cover && g[cfg.keyField]);
            if (!missing.length) return [];
            const adapted = missing.map((g) => ({
                cover: null,
                ...(cfg.withName ? { name: g.name } : {}),
                params: { [cfg.keyField]: g[cfg.keyField] },
            }));
            await cfg.ensureCovers(adapted, { download: downloadFile, log });
            const patched = missing
                .map((g, i) => ({ id: g.id, cover: adapted[i].cover }))
                .filter((entry) => entry.cover);
            // The downloaded cover is part of the scan (`resolve*Cover`), but the 10-minute TTL cache would still
            // hold the old list without it — clear it so the next open includes it.
            if (patched.length) loaders[cfg.loaderKey].invalidate();
            return patched;
        });
    }
    const networkCoverHandlers = Object.fromEntries(Object.entries(NETWORK_COVER_SOURCES)
        .map(([id, cfg]) => [id, buildNetworkCoverHandler(cfg)]));

    // EVERY registry emulator's root list uses the SAME `gameListHandler` (the cover comes ready from the
    // library module — decoded locally OR from the cache after the lazy network download). The single-argument
    // `findInstalledGamesCached(configRoot)` of PCSX2/DuckStation shares the cache key with the `fetch*Recent`
    // thunk — one scan, not two. melonDS ROM folders: melonDS's own `melonDS.toml` + the `melondsRomDirs` key.
    const emulatorListHandlers = Object.fromEntries(EMULATOR_REGISTRY.map((e) => [
        e.id, gameListHandler(`${e.name} games list error`, loaders[e.id], e.id),
    ]));

    // The SHARED emulator IPC: `list-emulator-games` { source } and `ensure-emulator-covers` { source, ids } — `source`
    // is whitelisted against the registry ids (the renderer cannot request an arbitrary loader). Unknown source →
    // `{ ok: false, items: [] }`.
    function listEmulatorGames(payload) {
        const source = payload && payload.source;
        const handler = typeof source === 'string' && Object.prototype.hasOwnProperty.call(emulatorListHandlers, source)
            ? emulatorListHandlers[source] : null;
        if (!handler) {
            log(`list-emulator-games: unknown source: ${JSON.stringify(source)}`);
            return Promise.resolve({ ok: false, items: [] });
        }
        return handler();
    }

    function ensureEmulatorCovers(payload) {
        const source = payload && payload.source;
        const handler = typeof source === 'string' && Object.prototype.hasOwnProperty.call(networkCoverHandlers, source)
            ? networkCoverHandlers[source] : null;
        if (!handler) {
            log(`ensure-emulator-covers: not a network-cover source: ${JSON.stringify(source)}`);
            return Promise.resolve({ ok: false, items: [] });
        }
        return handler(payload);
    }

    return { listEmulatorGames, ensureEmulatorCovers };
}

module.exports = { createEmulatorLists };
