// @ts-check
'use strict';

// The frame-generation setup wizard's actions (Settings → Games → Frame generation): install lsfg-vk 2.x (lib/frame-gen/lsfg-install.js),
// remove a leftover 1.x, open Lossless Scaling in Steam (Big Picture — the beta branch is chosen there), set an emulator's renderer to
// Vulkan (lib/frame-gen/emulator-vulkan.js). Every action runs ONLY for what the fresh status (lib/ipc/frame-gen-ipc.js) reports as
// missing — the renderer sends an id, never a path, package or URL. Background: docs/dev/frame-gen.md#the-setup-wizard

const os = require('os');
const { requireDeps } = require('./require-deps.js');
const { str } = require('../validate.js');
const { createLsfgInstaller } = require('../frame-gen/lsfg-install.js');
const { setVulkan } = require('../frame-gen/emulator-vulkan.js');
const { LOSSLESS_STEAM_APPID } = require('../frame-gen/lsfg-vk.js');
const { steamExecSpec, findSteamLauncher } = require('../launch/launch-specs.js');
const running = require('../launch/running.js');

/** The Steam URI that shows Lossless Scaling: its library page once installed (Properties → Betas), else its store page. Pure. */
function losslessSteamUri(installed) {
    return installed ? `steam://nav/games/details/${LOSSLESS_STEAM_APPID}` : `steam://store/${LOSSLESS_STEAM_APPID}`;
}

/**
 * @param {Object} deps
 * @param {(msg: string) => void} deps.log
 * @param {() => Array<{ id: string, name?: string, cmd?: string, args?: string[] }>} deps.getLaunchers the added launchers
 * @param {{ freshStatus: () => Promise<any>, invalidate: () => void }} deps.frameGen lib/ipc/frame-gen-ipc.js handlers
 * @param {(launch: import('../types.js').GameLaunch) => unknown} deps.spawnGame the launch controller (Steam is opened like a launch)
 * @param {(active: boolean) => void} [deps.onHostInstall] pauses the foreground guard while the polkit password dialog is up
 * @param {ReturnType<typeof createLsfgInstaller>} [deps.installer] for tests
 * @param {(launcher: any) => Promise<boolean>} [deps.isRunning] for tests
 * @param {typeof setVulkan} [deps.setRenderer] for tests
 */
function createFrameGenSetupHandlers(deps) {
    const {
        log, getLaunchers, frameGen, spawnGame, onHostInstall = () => {},
        installer = createLsfgInstaller({ log }),
        isRunning = async (launcher) => (await running.isLauncherRunning(launcher, os.homedir())).running,
        setRenderer = setVulkan,
    } = deps;
    requireDeps(deps, ['log', 'getLaunchers', 'frameGen', 'spawnGame'], 'createFrameGenSetupHandlers');

    /** `{ ok, version }` / `{ ok: false, error }` — only when no lsfg-vk 2.x is installed (never over a distro package). */
    async function installLsfgVk() {
        const status = await frameGen.freshStatus();
        if (!status.ok || status.layerVersion === status.supportedVersion) return { ok: false, error: 'nothing-to-install' };
        const res = await installer.install();
        frameGen.invalidate();
        return res;
    }

    /** `{ ok, removed, manual }` — the polkit dialog may come up for a distro package. */
    async function removeLegacy() {
        const status = await frameGen.freshStatus();
        const legacy = (status.ok && status.legacy) || [];
        if (!legacy.length) return { ok: false, error: 'nothing-to-remove' };
        const system = legacy.some((l) => l.scope === 'system');
        if (system) onHostInstall(true);
        try {
            return await installer.removeLegacy(legacy);
        } finally {
            if (system) onHostInstall(false);
            frameGen.invalidate();
        }
    }

    /** Opens Lossless Scaling in Steam Big Picture (library page, or the store page when not installed). */
    async function openLosslessSteam() {
        const status = await frameGen.freshStatus();
        const steam = findSteamLauncher(getLaunchers());
        const spec = steamExecSpec(steam, ['-gamepadui', '-tenfoot', losslessSteamUri(!!(status.lossless && status.lossless.installed))]);
        log(`[frame-gen] opening Lossless Scaling in Steam: ${spec.args[spec.args.length - 1]}`);
        spawnGame({ appId: steam ? steam.id : 'steam', cmd: spec.cmd, args: spec.args });
        frameGen.invalidate(); // the beta branch / install changes in Steam — the next open re-reads it
        return { ok: true };
    }

    /** @param {{ launcherId?: unknown }} payload `{ ok }` / `{ ok: false, error: 'not-needed'|'running'|'missing'|'edit'|… }` */
    async function setEmulatorVulkan(payload) {
        const id = str((payload || {}).launcherId, 200);
        const status = await frameGen.freshStatus();
        const app = status.ok ? (status.apps || []).find((a) => a.launcherId === id) : null;
        const r = app && app.renderer;
        if (!r || !r.supported || r.ok || r.state === 'missing') return { ok: false, error: 'not-needed' };
        const launcher = getLaunchers().find((l) => l.id === id);
        const res = await setRenderer(id, { isRunning: () => isRunning(launcher), log });
        frameGen.invalidate();
        return res;
    }

    return { installLsfgVk, removeLegacy, openLosslessSteam, setEmulatorVulkan };
}

/** @param {Parameters<typeof createFrameGenSetupHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps */
function registerFrameGenSetupIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerFrameGenSetupIpc');
    const h = createFrameGenSetupHandlers(deps);
    ipcMain.handle('install-lsfg-vk', () => h.installLsfgVk());
    ipcMain.handle('remove-lsfg-vk-legacy', () => h.removeLegacy());
    ipcMain.handle('open-lossless-steam', () => h.openLosslessSteam());
    ipcMain.handle('set-emulator-vulkan', (event, payload) => h.setEmulatorVulkan(payload));
    return h;
}

module.exports = { createFrameGenSetupHandlers, registerFrameGenSetupIpc, losslessSteamUri };
