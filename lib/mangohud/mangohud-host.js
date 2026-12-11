// @ts-check
'use strict';

// MangoHud on the HOST: is its 64-bit Vulkan layer installed (an implicit-layer manifest `MangoHud.json` / `MangoHud.x86_64.json` in
// any of the Vulkan loader's folders — the distro package; a native emulator needs it), the flatpak extension id (a flatpak emulator
// needs that instead), a launcher's readiness from these (`mangohudAppReady`), and the env-only launch environment. `MANGOHUD=1` reaches Vulkan games only; an OpenGL game needs MangoHud's
// shim preloaded (`LD_PRELOAD`, what the `mangohud` command does) — given only where a host path works (the Steam wrapper:
// pressure-vessel maps it into the container, machine-verified 2026-12-03 on Brotato). Background: docs/dev/mangohud.md

const fs = require('fs');
const path = require('path');
const { implicitLayerDirs } = require('../frame-gen/lsfg-vk.js');
const { mangohudConfigString } = require('./mangohud-layout.js');

/** The flatpak Vulkan-layer extension of MangoHud (branch = the app runtime's VulkanLayer branch, lib/flatpak/flatpak-vulkan-layer.js). */
const MANGOHUD_LAYER_EXTENSION = 'org.freedesktop.Platform.VulkanLayer.MangoHud';

/** MangoHud's OpenGL shim, as the `mangohud` command preloads it: `$LIB` is expanded by ld.so (lib64 / lib/x86_64-linux-gnu / lib). */
const MANGOHUD_GL_SHIM = '/usr/$LIB/mangohud/libMangoHud_shim.so';
/** Where the distros put it (`$LIB` of a 64-bit process): Fedora, Debian/Ubuntu, Arch. */
const GL_SHIM_DIRS = ['/usr/lib64/mangohud', '/usr/lib/x86_64-linux-gnu/mangohud', '/usr/lib/mangohud'];

/** The 64-bit manifest names (`MangoHud.x86.json` is the 32-bit one — an emulator does not load it). */
const MANIFEST_RE = /^MangoHud(\.x86_64)?\.json$/i;

/**
 * @param {{ home?: string, readdir?: (dir: string) => string[] }} [opts]
 * @returns {{ installed: boolean, manifest: string|null }}
 */
function detectMangohudLayer(opts = {}) {
    const readdir = opts.readdir || ((dir) => fs.readdirSync(dir));
    for (const dir of implicitLayerDirs(opts.home)) {
        let names = [];
        try { names = readdir(dir); } catch { continue; }
        const hit = names.find((n) => MANIFEST_RE.test(n));
        if (hit) return { installed: true, manifest: path.join(dir, hit) };
    }
    return { installed: false, manifest: null };
}

/** Is MangoHud's OpenGL shim installed on the host (the distro package)? @param {(file: string) => boolean} [exists] */
function hostGlShimInstalled(exists = (f) => fs.existsSync(f)) {
    return GL_SHIM_DIRS.some((dir) => exists(path.join(dir, 'libMangoHud_shim.so')));
}

/**
 * The launch env: `MANGOHUD=1` turns the (implicit) layer on, `MANGOHUD_CONFIG` carries the look; `glShim` adds the OpenGL shim as an
 * APPEND (`LD_PRELOAD+` — the Steam wrapper adds it to the list Steam already set, lib/steam-env/steam-env-files.js). Pure.
 * @param {import('./mangohud-layout.js').MangohudSettings} settings
 * @param {{ glShim?: boolean }} [opts]
 * @returns {Record<string, string>}
 */
function mangohudEnv(settings, opts = {}) {
    const env = { MANGOHUD: '1', MANGOHUD_CONFIG: mangohudConfigString(settings) };
    if (opts.glShim) env['LD_PRELOAD+'] = MANGOHUD_GL_SHIM;
    return env;
}

/**
 * A launcher's readiness from the host layer, its sandbox check and its renderer. Pure.
 * @param {{ installed: boolean }} host
 * @param {{ layerInstalled?: boolean, error?: boolean }|null} sandbox `null` = native launcher
 * @param {{ supported: boolean, ok?: boolean }|null} renderer `null` = not known (a custom ROM source) — does not block
 */
function mangohudAppReady(host, sandbox, renderer) {
    if (renderer && (!renderer.supported || !renderer.ok)) return false;
    if (!sandbox) return host.installed;
    return !sandbox.error && !!sandbox.layerInstalled;
}

module.exports = { MANGOHUD_LAYER_EXTENSION, MANGOHUD_GL_SHIM, detectMangohudLayer, hostGlShimInstalled, mangohudEnv, mangohudAppReady };
