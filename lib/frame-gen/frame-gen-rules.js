// @ts-check
'use strict';

// The pure rules of frame generation (lsfg-vk 2.x): the supported layer version, a launcher's readiness from the host state, the display
// a game will show on, and the base-FPS cap of a PC game (refresh rate ÷ multiplier). The IO around them: lib/ipc/frame-gen-ipc.js.
// Background: docs/dev/frame-gen.md

/** The supported lsfg-vk major version (env-only mode, `LSFGVK_*` names). */
const SUPPORTED_LAYER_VERSION = 2;

/**
 * A launcher's readiness from the host state + its sandbox check + its renderer. Pure.
 * @param {{ version: number|null }} layer @param {string|null} dll
 * @param {{ layerInstalled?: boolean, dllVisible?: boolean|null, error?: boolean }|null} sandbox `null` = native launcher
 * @param {{ supported: boolean, ok?: boolean }|null} [renderer] `null` = not known (a custom ROM source) — does not block
 */
function appReady(layer, dll, sandbox, renderer = null) {
    if (layer.version !== SUPPORTED_LAYER_VERSION || !dll) return false;
    if (renderer && (!renderer.supported || !renderer.ok)) return false;
    if (!sandbox) return true;
    return !sandbox.error && !!sandbox.layerInstalled && sandbox.dllVisible === true;
}

/**
 * The display a game will show on: the primary active output (priority 1, else the lowest), with a known refresh rate. Pure.
 * @param {Array<{ name: string, refresh?: number|null, active: boolean, priority: number }>} monitors
 * @returns {{ name: string, refresh: number }|null}
 */
function frameGenDisplay(monitors) {
    const active = (monitors || []).filter((m) => m && m.active && Number(m.refresh) > 0);
    active.sort((a, b) => (a.priority || Infinity) - (b.priority || Infinity));
    return active.length ? { name: active[0].name, refresh: Number(active[0].refresh) } : null;
}

/**
 * The FPS cap of a PC game with frame generation: the base FPS whose multiple still fits the display (120 Hz, 2× → 60), as DXVK's
 * (Direct3D 8-11) and vkd3d-proton's (Direct3D 12) own limiter env — a native Linux game ignores them. `{}` = no cap. Pure.
 * @param {{ refresh: number }|null} display @param {number} multiplier
 * @returns {Record<string, string>}
 */
function fpsCapEnv(display, multiplier) {
    if (!display || !(display.refresh > 0) || !multiplier) return {};
    const fps = String(Math.max(1, Math.round(display.refresh / multiplier)));
    return { DXVK_FRAME_RATE: fps, VKD3D_FRAME_RATE: fps };
}

module.exports = { SUPPORTED_LAYER_VERSION, appReady, frameGenDisplay, fpsCapEnv };
