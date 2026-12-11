// @ts-check
'use strict';

// lsfg-vk inside a flatpak emulator's sandbox: the app needs (1) the lsfg-vk Vulkan-layer extension on the branch its RUNTIME expects
// (`org.freedesktop.Platform.VulkanLayer.lsfgvk//<branch>` — lib/flatpak/flatpak-vulkan-layer.js `createVulkanLayerExtension`) and (2) read access to the
// folder of the host's Lossless Scaling DLL. Checks both and installs the extension. The DLL permission itself is granted through
// lib/launchers/flatpak-grants.js (recorded, revocable). Background: docs/dev/frame-gen.md#flatpak

const path = require('path');
const { readFlatpakFilesystems, runFlatpak } = require('../flatpak/flatpak-cli.js');
const { createVulkanLayerExtension } = require('../flatpak/flatpak-vulkan-layer.js');
const { flatpakSees, defaultSandboxEnv } = require('../launchers/rom-access.js');

const LSFG_LAYER_EXTENSION = 'org.freedesktop.Platform.VulkanLayer.lsfgvk';

/**
 * @param {Object} [deps]
 * @param {(file: string, args: string[], opts?: any) => Promise<{ stdout: string }>} [deps.exec]
 * @param {(appId: string) => Promise<string[]|null>} [deps.readFilesystems]
 * @param {typeof runFlatpak} [deps.run]
 * @param {() => any} [deps.sandboxEnv]
 * @param {(msg: string) => void} [deps.log]
 */
function createLsfgFlatpak(deps = {}) {
    const { exec, readFilesystems = readFlatpakFilesystems, run, sandboxEnv = defaultSandboxEnv, log = () => {} } = deps;
    const layer = createVulkanLayerExtension({ extension: LSFG_LAYER_EXTENSION, tag: 'frame-gen', exec, run, log });

    /**
     * The sandbox readiness of one app. `dllVisible` is `null` when there is no DLL to check.
     * @param {string} appId @param {string|null} dllPath
     * @returns {Promise<{ appId: string, branch: string|null, layerInstalled: boolean, dllVisible: boolean|null, error?: boolean }>}
     */
    async function checkApp(appId, dllPath) {
        try {
            const [branch, filesystems] = await Promise.all([layer.branchFor(appId), dllPath ? readFilesystems(appId) : null]);
            const installed = branch ? await layer.installed(branch) : false;
            const dllVisible = dllPath && filesystems
                ? flatpakSees(path.dirname(dllPath), filesystems, { ...sandboxEnv(), appId }) : null;
            return { appId, branch, layerInstalled: installed, dllVisible };
        } catch (err) {
            log(`[frame-gen] flatpak check failed (${appId}): ${err.message}`);
            return { appId, branch: null, layerInstalled: false, dllVisible: null, error: true };
        }
    }

    return { checkApp, installLayer: layer.install };
}

module.exports = { LSFG_LAYER_EXTENSION, createLsfgFlatpak };
