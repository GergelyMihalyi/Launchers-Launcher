// @ts-check
'use strict';

// The FPS cap of a Zink game with frame generation (user decision 2026-12-03). The usual cap (`DXVK_FRAME_RATE`/`VKD3D_FRAME_RATE`,
// lib/frame-gen/frame-gen-rules.js `fpsCapEnv`) only acts in DXVK / VKD3D; an OpenGL game drawn through Zink (the `zink` Proton switch) has
// neither, and MangoHud's OpenGL limiter stays off under Zink. What is left is MangoHud's Vulkan layer `fps_limit` — and that layer sits
// BELOW lsfg-vk (it counts the generated frames too: 120 on a 120 Hz display with 2×, docs/dev/frame-gen.md), so it limits the OUTPUT:
// base cap × multiplier (≈ the refresh rate), which holds the game at the base cap. With vsync on, the display already does that; the
// limit matters without vsync / with VRR. MangoHud off for the game → its layer is turned on hidden (`no_display`) just for the limit —
// unless the CLIENT runs MangoHud itself (a Steam launch option `mangohud %command%`): then `read_cfg`, the user's own MangoHud.conf
// with its overlay shown (`MANGOHUD_CONFIG` alone would replace it, and `no_display` hid the overlay the user turned on).
// Pure; applied to the merged generated env (lib/launch/game-launch-env.js, lib/ipc/steam-env-ipc.js). Background: docs/dev/frame-gen.md

/** Does a Steam launch option run MangoHud itself (the `mangohud` wrapper word or `MANGOHUD=1`)? Pure. @param {string} option */
function launchOptionRunsMangoHud(option) {
    return /(^|[\s;&|])mangohud(\s|$)/.test(option) || /(^|\s)MANGOHUD=1(\s|$)/.test(option);
}

/**
 * @param {Record<string, string>} env the merged generated env of a game
 * @param {{ clientOverlay?: boolean }} [opts] `clientOverlay`: the client runs MangoHud itself for this game
 * @returns {{ env: Record<string, string>, fpsLimit: number|null }} `fpsLimit` = the output limit set (null = not a Zink game with a cap)
 */
function withZinkFpsLimit(env, { clientOverlay = false } = {}) {
    const base = Number(env.DXVK_FRAME_RATE);
    const multiplier = Number(env.LSFGVK_MULTIPLIER);
    if (env.MESA_LOADER_DRIVER_OVERRIDE !== 'zink' || !(base > 0) || !(multiplier > 0)) return { env, fpsLimit: null };
    const fpsLimit = Math.round(base * multiplier);
    // the overlay's own look kept (shown); off → hidden, only the limiter
    const config = env.MANGOHUD === '1' ? (env.MANGOHUD_CONFIG || '') : (clientOverlay ? 'read_cfg' : 'no_display');
    if (/(^|,)fps_limit=/.test(config)) return { env, fpsLimit: null };
    return { env: { ...env, MANGOHUD: '1', MANGOHUD_CONFIG: [config, `fps_limit=${fpsLimit}`].filter(Boolean).join(',') }, fpsLimit };
}

module.exports = { withZinkFpsLimit, launchOptionRunsMangoHud };
