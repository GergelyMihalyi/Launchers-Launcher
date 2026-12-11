// @ts-check
'use strict';

// Frame generation (lsfg-vk 2.x, Lossless Scaling) IPC: the readiness status (host layer + a leftover 1.x, Lossless Scaling on Steam and
// its DLL, per emulator: Vulkan renderer, and for a flatpak one the layer extension + DLL access), the per-game multiplier and flow
// scale, the global light mode, and the two confirmed fixes (install the layer extension, grant read access to the DLL folder), plus the
// display the game will show on (its refresh rate caps the useful multiplier: base fps × multiplier above it slows the emulator down, it
// waits for the display). `launchEnv(key)` gives the launch-time env (lib/launch/game-launch-env.js).
// The path-based launches (emulators, RetroArch, custom ROM sources — the same games that take launch options) + the Heroic games and the
// registry's `freshEnv` sources (RecompLauncher) — their env goes through the launcher, which passes its own env on to the game — + the
// Steam games (through the launch-option wrapper's env file). A Heroic / Steam game is not slowed by its frame rate: its base FPS is capped
// to (refresh rate ÷ multiplier) instead (`fpsCapEnv`, DXVK / vkd3d-proton — on by default, per game).
// Background: docs/dev/frame-gen.md

const path = require('path');
const { pathToFileURL } = require('url');
const { requireDeps } = require('./require-deps.js');
const { str, flatpakAppId } = require('../validate.js');
const { flatpakRunAppId } = require('../flatpak/flatpak-parse.js');
const { createTtlCache, GAMES_CACHE_TTL_MS } = require('../ttl-cache.js');
const { detectLayer, findLosslessInstall, findLosslessLogo, frameGenEnv } = require('../frame-gen/lsfg-vk.js');
const { findLegacyLayers, LSFG_VK_RELEASE } = require('../frame-gen/lsfg-install.js');
const { rendererState } = require('../frame-gen/emulator-vulkan.js');
const { createLsfgFlatpak } = require('../frame-gen/lsfg-flatpak.js');
const { createFrameGenStore } = require('../frame-gen/frame-gen-store.js');
const { createFlatpakGrants } = require('../launchers/flatpak-grants.js');
const { envBlockedFor } = require('../launchers/emulator-sources/emulator-sources.js');
const { SUPPORTED_LAYER_VERSION, appReady, frameGenDisplay, fpsCapEnv } = require('../frame-gen/frame-gen-rules.js');
const { PC_GAME_LAUNCHERS, envFeatureLaunchers } = require('../launch/game-launch-env.js');

/**
 * @param {Object} deps
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} deps.config
 * @param {((msg: string) => void) & { warn: (msg: string) => void, error: (msg: string) => void }} deps.log
 * @param {() => Array<{ id: string, name?: string, cmd?: string, args?: string[] }>} deps.getLaunchers the added launchers
 * @param {() => string} deps.defaultSteamRoot the Steam root (lib/launchers/steam-library.js `defaultSteamRoot`)
 * @param {() => Array<{ launcherId: string }>} [deps.getCustomGameSources]
 * @param {Record<string, any>} [deps.emulatorSources] the registry sources' descriptor (lib/launchers/emulator-sources/): a game whose
 *   launch holds its env back (`launch.envBlocked`) says so in `get-frame-gen` (`envBlocked`)
 * @param {() => Promise<Array<{ name: string, refresh?: number|null, active: boolean, priority: number }>>} [deps.listMonitors]
 *   lib/output/displays.js `listMonitors`
 * @param {() => void} [deps.onEnvChanged] a setting that changes a game's launch env was saved (the Steam env files' resync,
 *   lib/ipc/steam-env-ipc.js)
 * @param {typeof detectLayer} [deps.detect] for tests
 * @param {typeof findLosslessInstall} [deps.findLossless] for tests
 * @param {typeof findLosslessLogo} [deps.findLogo] for tests
 * @param {typeof findLegacyLayers} [deps.findLegacy] for tests
 * @param {typeof rendererState} [deps.rendererOf] for tests
 * @param {ReturnType<typeof createLsfgFlatpak>} [deps.lsfgFlatpak] for tests
 * @param {ReturnType<typeof createFlatpakGrants>} [deps.grants] for tests
 */
function createFrameGenHandlers(deps) {
    const {
        config, log, getLaunchers, defaultSteamRoot,
        getCustomGameSources = () => [], listMonitors = async () => [], onEnvChanged = () => {}, emulatorSources = {},
        detect = detectLayer, findLossless = findLosslessInstall, findLogo = findLosslessLogo, findLegacy = findLegacyLayers, rendererOf = rendererState,
        lsfgFlatpak = createLsfgFlatpak({ log }),
        grants = createFlatpakGrants({ config, log }),
    } = deps;
    requireDeps(deps, ['config', 'log', 'getLaunchers', 'defaultSteamRoot'], 'createFrameGenHandlers');
    const store = createFrameGenStore(config);

    function host() {
        let lossless = { installed: false, betaKey: null, dll: null };
        try { lossless = findLossless(defaultSteamRoot()); } catch (err) { log(`[frame-gen] Lossless Scaling lookup error: ${err.message}`); }
        return { layer: detect(), dll: lossless.dll, lossless };
    }

    async function computeStatus() {
        const { layer, dll, lossless } = host();
        const apps = await Promise.all(envFeatureLaunchers(getLaunchers(), getCustomGameSources()).map(async (l) => {
            const appId = l.cmd === 'flatpak' ? flatpakRunAppId(l.args) : null;
            const sandbox = appId ? await lsfgFlatpak.checkApp(appId, dll) : null;
            const renderer = rendererOf(l.id);
            return {
                launcherId: l.id, name: l.name || l.id, appId, flatpak: !!appId, pc: PC_GAME_LAUNCHERS.includes(l.id),
                branch: sandbox ? sandbox.branch : null,
                layerInstalled: sandbox ? sandbox.layerInstalled : null,
                dllVisible: sandbox ? sandbox.dllVisible : null,
                checkFailed: !!(sandbox && sandbox.error),
                renderer, unsupported: !!(renderer && !renderer.supported),
                ready: appReady(layer, dll, sandbox, renderer),
            };
        }));
        return {
            ok: true, layerVersion: layer.version, supportedVersion: SUPPORTED_LAYER_VERSION, dll,
            release: LSFG_VK_RELEASE.version, legacy: findLegacy(),
            lossless: { installed: lossless.installed, betaKey: lossless.betaKey, dllName: dll ? path.basename(dll) : null },
            performance: store.performance(), apps,
        };
    }
    const cachedStatus = createTtlCache(computeStatus, GAMES_CACHE_TTL_MS);

    /** The cached host + app readiness. @param {{ refresh?: boolean }} [opts] */
    async function readiness(opts) {
        if (opts && opts.refresh) cachedStatus.invalidate();
        try {
            return await cachedStatus();
        } catch (err) {
            log.error(`[frame-gen] status error: ${err.message}`);
            return { ok: false, apps: [] };
        }
    }

    // NOT cached with the rest: the output can change any time (TV mode, a monitor switch); `null` = unknown.
    async function currentDisplay() {
        try {
            return frameGenDisplay(await listMonitors());
        } catch (err) {
            log(`[frame-gen] display query error: ${err.message}`);
            return null;
        }
    }

    /**
     * `{ ok, layerVersion, supportedVersion, dll, performance, apps: [...], display: { name, refresh }|null }`
     * @param {{ refresh?: boolean }} [opts]
     */
    async function getStatus(opts) {
        const [status, display] = await Promise.all([readiness(opts), currentDisplay()]);
        return { ...status, display };
    }

    /**
     * Every game with frame generation on + the badge image: `{ ok, games: { <key>: multiplier }, badge }` (the renderer's cover
     * badge). `badge` = Lossless Scaling's logo from the Steam cache as a `file://` URL, `null` → the renderer's own duck.
     */
    function listGames() {
        let badge = null;
        try {
            const logo = findLogo(defaultSteamRoot());
            if (logo) badge = pathToFileURL(logo).href;
        } catch (err) {
            log(`[frame-gen] Lossless Scaling logo lookup error: ${err.message}`);
        }
        return { ok: true, games: store.games(), badge };
    }

    /** `envBlocked`: the reason code ('' = none) this game's next launch goes without the per-game env (RecompLauncher: 'setup').
     * @param {unknown} key */
    function getGame(key) {
        const k = str(key, 4096);
        return {
            ok: true, multiplier: store.multiplierFor(k), fpsCap: store.fpsCapFor(k), flowScale: store.flowScaleFor(k),
            envBlocked: envBlockedFor(emulatorSources, k),
        };
    }

    /** @param {{ key?: unknown, flowScale?: unknown }} payload */
    function setFlowScale(payload) {
        const p = payload || {};
        const res = store.setFlowScale(p.key, p.flowScale);
        if (res.ok) {
            log(`[frame-gen] ${p.key}: flow scale ${Math.round(res.flowScale * 100)}%`);
            onEnvChanged();
        }
        return res;
    }

    /** @param {{ key?: unknown, on?: unknown }} payload */
    function setFpsCap(payload) {
        const p = payload || {};
        const res = store.setFpsCap(p.key, p.on);
        if (res.ok) {
            log(`[frame-gen] ${p.key}: FPS cap ${res.on ? 'on' : 'off'}`);
            onEnvChanged();
        }
        return res;
    }

    /** @param {{ key?: unknown, multiplier?: unknown }} payload */
    function setGame(payload) {
        const p = payload || {};
        const res = store.setMultiplier(p.key, p.multiplier);
        if (res.ok) {
            log(`[frame-gen] ${p.key}: ${res.multiplier ? `${res.multiplier}×` : 'off'}`);
            onEnvChanged();
        }
        return res;
    }

    /** @param {unknown} on */
    function setPerformance(on) {
        const res = store.setPerformance(on);
        cachedStatus.invalidate();
        onEnvChanged();
        return res;
    }

    // The two fixes run ONLY for an app the fresh status reports as needing it — the renderer cannot request an arbitrary
    // extension branch or folder.
    async function findApp(appId) {
        const id = flatpakAppId(appId);
        if (!id) return null;
        const status = await readiness({ refresh: true });
        return { status, app: (status.apps || []).find((a) => a.appId === id) || null };
    }

    /** @param {{ appId?: unknown }} payload */
    async function installLayer(payload) {
        const found = await findApp((payload || {}).appId);
        const app = found && found.app;
        if (!app || !app.branch || app.layerInstalled) return { ok: false, error: 'nothing to install' };
        const res = await lsfgFlatpak.installLayer(app.branch);
        cachedStatus.invalidate();
        return res;
    }

    /** @param {{ appId?: unknown }} payload */
    async function grantDll(payload) {
        const found = await findApp((payload || {}).appId);
        const app = found && found.app;
        const dll = found && found.status.dll;
        if (!app || !dll || app.dllVisible !== false) return { ok: false, reason: 'nothing to grant' };
        const res = await grants.grant(app.appId, path.dirname(dll), { readOnly: true });
        cachedStatus.invalidate();
        return res;
    }

    /**
     * The launch-time env of a game (empty when off). Synchronous: the DLL lookup is a few small file reads.
     * @param {string} key the per-game key (lib/ipc/launch-ipc.js)
     * @param {{ quiet?: boolean }} [opts] `quiet` = no log line (the Steam env files' resync, lib/ipc/steam-env-ipc.js)
     * @returns {Record<string, string>}
     */
    function launchEnv(key, opts = {}) {
        const multiplier = store.multiplierFor(key);
        if (!multiplier) return {};
        const { layer, dll } = host();
        if (layer.version !== SUPPORTED_LAYER_VERSION || !dll) {
            if (opts.quiet) return {};
            log.warn(`[frame-gen] ${key}: ${multiplier}× requested, but lsfg-vk ${SUPPORTED_LAYER_VERSION}.x or the Lossless Scaling DLL is missing — launching without`);
            return {};
        }
        const flowScale = store.flowScaleFor(key);
        if (!opts.quiet) {
            log(`[frame-gen] ${key}: ${multiplier}×${store.performance() ? ' (light mode)' : ''}${flowScale !== 1 ? `, flow scale ${Math.round(flowScale * 100)}%` : ''}`);
        }
        return frameGenEnv({ multiplier, performance: store.performance(), dllPath: dll, flowScale });
    }

    /**
     * The base-FPS cap env of a PC game (Heroic) with frame generation on, from the display it will show on. Async (the monitor query);
     * never throws.
     * @param {string} key @param {{ quiet?: boolean }} [opts] `quiet` = no log line @returns {Promise<Record<string, string>>}
     */
    async function launchFpsCapEnv(key, opts = {}) {
        const multiplier = store.multiplierFor(key);
        if (!multiplier || !store.fpsCapFor(key)) return {};
        const env = fpsCapEnv(await currentDisplay(), multiplier);
        if (!opts.quiet) log(`[frame-gen] ${key}: FPS cap ${env.DXVK_FRAME_RATE || 'unknown (no display refresh rate)'}`);
        return env;
    }

    return {
        getStatus, getGame, setGame, setFpsCap, setFlowScale, fpsCapEnv: launchFpsCapEnv, setPerformance, installLayer, grantDll, launchEnv, listGames,
        freshStatus: () => readiness({ refresh: true }), invalidate: () => cachedStatus.invalidate(),
    };
}

/**
 * @param {Parameters<typeof createFrameGenHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerFrameGenIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerFrameGenIpc');
    const h = createFrameGenHandlers(deps);
    ipcMain.handle('get-frame-gen-status', (event, opts) => h.getStatus(opts));
    ipcMain.handle('get-frame-gen', (event, key) => h.getGame(key));
    ipcMain.handle('get-frame-gen-games', () => h.listGames());
    ipcMain.handle('set-frame-gen', (event, payload) => h.setGame(payload));
    ipcMain.handle('set-frame-gen-fps-cap', (event, payload) => h.setFpsCap(payload));
    ipcMain.handle('set-frame-gen-flow-scale', (event, payload) => h.setFlowScale(payload));
    ipcMain.handle('set-frame-gen-performance', (event, on) => h.setPerformance(on));
    ipcMain.handle('install-frame-gen-layer', (event, payload) => h.installLayer(payload));
    ipcMain.handle('grant-frame-gen-dll', (event, payload) => h.grantDll(payload));
    return h;
}

module.exports = { createFrameGenHandlers, registerFrameGenIpc };
