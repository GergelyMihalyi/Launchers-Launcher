// @ts-check
'use strict';

// The upper bound of an `ipcMain.handle` + its per-channel overrides (one domain file of lib/timings.js — require that, not this).

const {
    HOST_PACKAGE_INSTALL_TIMEOUT_MS, FLATPAK_REMOTE_TIMEOUT_MS, FLATPAK_INSTALL_TIMEOUT_MS, LSFG_DOWNLOAD_TIMEOUT_MS, LSFG_EXTRACT_TIMEOUT_MS,
} = require('./exec-timings.js');

// --- IPC `invoke` upper bound (lib/ipc/ipc-guard.js) ---
// Upper bound of an `ipcMain.handle` response: even a never-settling handler must not keep the UI loading
// forever (the renderer gets a rejection → error state). The internal chains (exec, worker scan, warmup step)
// have their own limits BELOW it; legitimately long operations are overridden per channel.
const IPC_HANDLE_TIMEOUT_MS = 120000;
// The SYNCHRONOUS part of an IPC listener / handler longer than this blocked the whole main process (no other IPC, timer or window event
// meanwhile — a `stat` on a sleeping NFS share froze the UI this way) → a `[ipc] … blocked the main process` warning (lib/ipc/ipc-guard.js).
const IPC_SYNC_BLOCK_WARN_MS = 100;
const IPC_HANDLE_TIMEOUT_OVERRIDES = Object.freeze({
    'install-host-packages': HOST_PACKAGE_INSTALL_TIMEOUT_MS + 60000, // pkcon / pkexec + the polkit password
    'refresh-games': 5 * 60000, // full rescan (the worker-scan limit + the synchronous steps)
    // the lsfg-vk / MangoHud layer extension (lib/flatpak/flatpak-vulkan-layer.js `createVulkanLayerExtension`): remote-add + install + the fresh status check
    'install-frame-gen-layer': FLATPAK_REMOTE_TIMEOUT_MS + FLATPAK_INSTALL_TIMEOUT_MS + 60000,
    'install-mangohud-layer': FLATPAK_REMOTE_TIMEOUT_MS + FLATPAK_INSTALL_TIMEOUT_MS + 60000,
    // lsfg-vk 2.x: download + list + unpack; removing a 1.x package: the package manager + the polkit password
    'install-lsfg-vk': LSFG_DOWNLOAD_TIMEOUT_MS + 2 * LSFG_EXTRACT_TIMEOUT_MS + 60000,
    'remove-lsfg-vk-legacy': HOST_PACKAGE_INSTALL_TIMEOUT_MS + 60000,
});

module.exports = {
    IPC_HANDLE_TIMEOUT_MS, IPC_SYNC_BLOCK_WARN_MS, IPC_HANDLE_TIMEOUT_OVERRIDES,
};
