// @ts-check
'use strict';

// MangoHud (performance overlay) IPC: the readiness status (host layer, per emulator: Vulkan renderer, and for a flatpak one the
// MangoHud layer extension), the global settings (default on/off + the look) with the layout the preview draws, the per-game override
// (default / on / off), the confirmed extension install, the cover badge (`get-mangohud-games`). `launchEnv(key)` gives the launch-time
// env (lib/launch/game-launch-env.js); with `hostPreload` (the Steam wrapper) also the OpenGL shim, when the host has it.
// The games that take frame generation too (lib/launch/game-launch-env.js `envFeatureLaunchers`): path-based launches, Heroic, the registry's
// `freshEnv` sources (RecompLauncher: through a fresh process of it), and Steam (through the launch-option wrapper, lib/ipc/steam-env-ipc.js).
// Background: docs/dev/mangohud.md

const { requireDeps } = require('./require-deps.js');
const { pathToFileURL } = require('url');
const { str, flatpakAppId } = require('../validate.js');
const { flatpakRunAppId, createVulkanLayerExtension } = require('../flatpak.js');
const { createTtlCache, GAMES_CACHE_TTL_MS } = require('../ttl-cache.js');
const { rendererState } = require('../frame-gen/emulator-vulkan.js');
const { envFeatureLaunchers } = require('../launch/game-launch-env.js');
const { MANGOHUD_LAYER_EXTENSION, detectMangohudLayer, hostGlShimInstalled, mangohudEnv, mangohudAppReady } = require('../mangohud/mangohud-host.js');
const { mangohudBadgeIcon } = require('../mangohud/mangohud-icon.js');
const { resolveMangohudLayout, mangohudOptions } = require('../mangohud/mangohud-layout.js');
const { createMangohudStore } = require('../mangohud/mangohud-store.js');

/**
 * @param {Object} deps
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} deps.config
 * @param {((msg: string) => void) & { warn: (msg: string) => void, error: (msg: string) => void }} deps.log
 * @param {() => Array<{ id: string, name?: string, cmd?: string, args?: string[] }>} deps.getLaunchers the added launchers
 * @param {() => Array<{ launcherId: string }>} [deps.getCustomGameSources]
 * @param {() => void} [deps.onEnvChanged] a setting that changes a game's launch env was saved (the Steam env files' resync,
 *   lib/ipc/steam-env-ipc.js)
 * @param {typeof detectMangohudLayer} [deps.detect] for tests
 * @param {typeof hostGlShimInstalled} [deps.glShimInstalled] for tests
 * @param {typeof mangohudBadgeIcon} [deps.badgeIcon] for tests
 * @param {typeof rendererState} [deps.rendererOf] for tests
 * @param {ReturnType<typeof createVulkanLayerExtension>} [deps.layerExt] for tests
 */
function createMangohudHandlers(deps) {
    const {
        config, log, getLaunchers, getCustomGameSources = () => [], onEnvChanged = () => {},
        detect = detectMangohudLayer, glShimInstalled = hostGlShimInstalled, badgeIcon = mangohudBadgeIcon, rendererOf = rendererState,
        layerExt = createVulkanLayerExtension({ extension: MANGOHUD_LAYER_EXTENSION, tag: 'mangohud', log }),
    } = deps;
    requireDeps(deps, ['config', 'log', 'getLaunchers'], 'createMangohudHandlers');
    const store = createMangohudStore(config);

    /** @param {string} appId */
    async function checkSandbox(appId) {
        try {
            const branch = await layerExt.branchFor(appId);
            return { branch, layerInstalled: branch ? await layerExt.installed(branch) : false };
        } catch (err) {
            log(`[mangohud] flatpak check failed (${appId}): ${err.message}`);
            return { branch: null, layerInstalled: false, error: true };
        }
    }

    async function computeReadiness() {
        const host = detect();
        const apps = await Promise.all(envFeatureLaunchers(getLaunchers(), getCustomGameSources()).map(async (l) => {
            const appId = l.cmd === 'flatpak' ? flatpakRunAppId(l.args) : null;
            const sandbox = appId ? await checkSandbox(appId) : null;
            const renderer = rendererOf(l.id);
            return {
                launcherId: l.id, name: l.name || l.id, appId, flatpak: !!appId,
                branch: sandbox ? sandbox.branch : null,
                layerInstalled: sandbox ? sandbox.layerInstalled : null,
                checkFailed: !!(sandbox && sandbox.error),
                renderer, unsupported: !!(renderer && !renderer.supported),
                ready: mangohudAppReady(host, sandbox, renderer),
            };
        }));
        return { host, apps };
    }
    const cachedReadiness = createTtlCache(computeReadiness, GAMES_CACHE_TTL_MS);

    /** @param {{ refresh?: boolean }} [opts] */
    async function readiness(opts) {
        if (opts && opts.refresh) cachedReadiness.invalidate();
        try {
            return { ok: true, ...(await cachedReadiness()) };
        } catch (err) {
            log.error(`[mangohud] status error: ${err.message}`);
            return { ok: false, host: { installed: false, manifest: null }, apps: [] };
        }
    }

    function settingsPayload() {
        const settings = store.settings();
        return { settings, layout: resolveMangohudLayout(settings) };
    }

    /**
     * `{ ok, host: { installed }, apps: [...], settings, layout, options }` — the settings are read fresh, the readiness is cached.
     * @param {{ refresh?: boolean }} [opts]
     */
    async function getStatus(opts) {
        const r = await readiness(opts);
        return { ...r, ...settingsPayload(), options: mangohudOptions() };
    }

    /** @param {unknown} patch → `{ ok, settings, layout }` */
    function setSettings(patch) {
        const res = store.setSettings(patch);
        if (!res.ok) return { ok: false };
        log(`[mangohud] settings: ${JSON.stringify(patch)}`);
        onEnvChanged();
        return { ok: true, ...settingsPayload() };
    }

    function resetLook() {
        store.resetLook();
        log('[mangohud] look reset to the defaults');
        onEnvChanged();
        return { ok: true, ...settingsPayload() };
    }

    /** @param {unknown} key → `{ ok, mode, defaultOn }` */
    function getGame(key) {
        return { ok: true, mode: store.gameMode(str(key, 4096)), defaultOn: store.settings().enabled };
    }

    /** @param {{ key?: unknown, mode?: unknown }} payload */
    function setGame(payload) {
        const p = payload || {};
        const res = store.setGameMode(p.key, p.mode);
        if (!res.ok) return { ok: false };
        log(`[mangohud] ${p.key}: ${res.mode}`);
        onEnvChanged();
        return { ok: true, mode: res.mode, defaultOn: store.settings().enabled };
    }

    /**
     * The cover badge's data: `{ ok, defaultOn, games: { <key>: true|false }, badge, badgeTile }` — the renderer decides per cover (the
     * default covers every game that takes the overlay). `badge` = MangoHud's own icon as a `file://` URL (transparent copy, or with
     * `badgeTile` the original with its background → rounded corners), `null` → the renderer's own drawing.
     */
    function listGames() {
        let badge = null;
        let badgeTile = false;
        try {
            const icon = badgeIcon();
            if (icon) {
                badge = pathToFileURL(icon.file).href;
                badgeTile = icon.tile;
            }
        } catch (err) {
            log(`[mangohud] icon lookup error: ${err.message}`);
        }
        return { ok: true, defaultOn: store.settings().enabled, games: store.games(), badge, badgeTile };
    }

    /** Only for an app the fresh status reports as needing it — the renderer cannot request an arbitrary branch. @param {{ appId?: unknown }} payload */
    async function installLayer(payload) {
        const id = flatpakAppId((payload || {}).appId);
        if (!id) return { ok: false, error: 'nothing to install' };
        const status = await readiness({ refresh: true });
        const app = (status.apps || []).find((a) => a.appId === id);
        if (!app || !app.branch || app.layerInstalled) return { ok: false, error: 'nothing to install' };
        const res = await layerExt.install(app.branch);
        cachedReadiness.invalidate();
        return res;
    }

    /**
     * The launch-time env of a game (empty when the overlay is off for it). No readiness check: without the layer the env does
     * nothing, and the settings view shows what is missing.
     * @param {string} key the per-game key (lib/ipc/launch-ipc.js)
     * @returns {Record<string, string>}
     */
    /** @param {string} key @param {{ quiet?: boolean }} [opts] `quiet` = no log line (the Steam env files' resync) */
    /**
     * @param {string} key
     * @param {{ quiet?: boolean, hostPreload?: boolean }} [opts] `hostPreload` = the target takes a host-path `LD_PRELOAD` append (the
     *   Steam wrapper) → the OpenGL shim too, so an OpenGL game shows the overlay
     */
    function launchEnv(key, opts = {}) {
        if (!store.enabledFor(key)) return {};
        const settings = store.settings();
        const glShim = !!opts.hostPreload && glShimInstalled();
        if (!opts.quiet) log(`[mangohud] ${key}: on (${settings.preset}${glShim ? ', + OpenGL' : ''})`);
        return mangohudEnv(settings, { glShim });
    }

    return {
        getStatus, setSettings, resetLook, getGame, setGame, installLayer, launchEnv, listGames,
        invalidate: () => cachedReadiness.invalidate(),
    };
}

/**
 * @param {Parameters<typeof createMangohudHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerMangohudIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerMangohudIpc');
    const h = createMangohudHandlers(deps);
    ipcMain.handle('get-mangohud-status', (event, opts) => h.getStatus(opts));
    ipcMain.handle('set-mangohud-settings', (event, patch) => h.setSettings(patch));
    ipcMain.handle('reset-mangohud-look', () => h.resetLook());
    ipcMain.handle('get-mangohud-game', (event, key) => h.getGame(key));
    ipcMain.handle('set-mangohud-game', (event, payload) => h.setGame(payload));
    ipcMain.handle('install-mangohud-layer', (event, payload) => h.installLayer(payload));
    ipcMain.handle('get-mangohud-games', () => h.listGames());
    return h;
}

module.exports = { createMangohudHandlers, registerMangohudIpc };
