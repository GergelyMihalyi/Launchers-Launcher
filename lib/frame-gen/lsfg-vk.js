// @ts-check
'use strict';

// lsfg-vk (Lossless Scaling frame generation as a Vulkan layer) on the HOST: which layer version is installed, where the user's own
// Lossless Scaling DLL is (`lsfg-vk.dll` on the Steam "lsfg-vk" beta branch, `Lossless.dll` otherwise), and the env-only launch
// environment of a game (`LSFGVK_ENV=1` — the user's `~/.config/lsfg-vk/conf.toml` is never touched). Only lsfg-vk 2.x is supported (a 1.x install is recognized so the UI can ask for an update).
// Background: docs/dev/frame-gen.md

const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseLibraryFolders } = require('../launchers/steam-library.js');

/** The frame multipliers offered per game (2× = one generated frame per rendered frame). */
const LSFG_MULTIPLIERS = Object.freeze([2, 3, 4]);

/** The flow scales offered per game: the resolution the motion is estimated at (lower = lighter, less precise motion). 1 = the
 * lsfg-vk default (never sent); the layer accepts 0.25–1.0 and refuses to start outside it. */
const LSFG_FLOW_SCALES = Object.freeze([1, 0.75, 0.5, 0.25]);

/** Lossless Scaling's Steam appid — the DLL comes from the user's own purchased copy, never shipped. */
const LOSSLESS_STEAM_APPID = '993090';
const LOSSLESS_DEFAULT_INSTALLDIR = 'Lossless Scaling';
/** The DLL names, preferred first: the Steam "lsfg-vk" beta branch (meant for lsfg-vk 2.x) ships `lsfg-vk.dll`. */
const LOSSLESS_DLLS = Object.freeze(['lsfg-vk.dll', 'Lossless.dll']);

/** The implicit-layer manifest names: 2.x renamed the layer (`VK_LAYER_LSFGVK_…`), 1.x is `VK_LAYER_LS_…`. */
const LAYER_MANIFESTS = Object.freeze([
    { version: 2, file: 'VkLayer_LSFGVK_frame_generation.json' },
    { version: 1, file: 'VkLayer_LS_frame_generation.json' },
]);

/** The Vulkan loader's implicit-layer folders (user-local first, as the loader searches them). */
function implicitLayerDirs(home = os.homedir()) {
    return [
        path.join(home, '.local', 'share', 'vulkan', 'implicit_layer.d'),
        '/etc/vulkan/implicit_layer.d',
        '/usr/local/share/vulkan/implicit_layer.d',
        '/usr/share/vulkan/implicit_layer.d',
    ];
}

/**
 * The installed lsfg-vk layer: the NEWEST version found in any implicit-layer folder.
 * @param {{ home?: string, exists?: (p: string) => boolean }} [opts]
 * @returns {{ version: number|null, manifest: string|null }}
 */
function detectLayer(opts = {}) {
    const exists = opts.exists || ((p) => fs.existsSync(p));
    const dirs = implicitLayerDirs(opts.home);
    for (const { version, file } of LAYER_MANIFESTS) {
        for (const dir of dirs) {
            const manifest = path.join(dir, file);
            if (exists(manifest)) return { version, manifest };
        }
    }
    return { version: null, manifest: null };
}

/** `"installdir"` of an appmanifest (.acf) or `null`. @param {string} acfText */
function parseInstallDir(acfText) {
    const m = /"installdir"\s*"([^"]+)"/.exec(String(acfText));
    return m ? m[1] : null;
}

/** The `"BetaKey"` of an appmanifest (the chosen Steam beta branch) or `null`. @param {string} acfText */
function parseBetaKey(acfText) {
    const m = /"BetaKey"\s*"([^"]*)"/.exec(String(acfText));
    return m && m[1] ? m[1] : null;
}

/**
 * Lossless Scaling in any Steam library folder of `steamRoot`: whether it is installed (an appmanifest, or the default folder with a
 * DLL), its beta branch, and the DLL (`LOSSLESS_DLLS`, preferred name first) as a REAL path — a symlinked Steam root
 * (`~/.steam/steam`) is not what a flatpak permission must name.
 * @param {string} steamRoot e.g. `~/.steam/steam` (lib/launchers/steam-library.js `defaultSteamRoot`)
 * @param {{ readFile?: (p: string) => string, exists?: (p: string) => boolean, realpath?: (p: string) => string }} [io]
 * @returns {{ installed: boolean, betaKey: string|null, dll: string|null }}
 */
function findLosslessInstall(steamRoot, io = {}) {
    const readFile = io.readFile || ((p) => fs.readFileSync(p, 'utf8'));
    const exists = io.exists || ((p) => fs.existsSync(p));
    const realpath = io.realpath || ((p) => fs.realpathSync.native(p));
    let libraries = [steamRoot];
    try {
        libraries = [...new Set([steamRoot, ...parseLibraryFolders(readFile(path.join(steamRoot, 'steamapps', 'libraryfolders.vdf')))])];
    } catch (err) {
        // no libraryfolders.vdf → only the Steam root itself
    }
    let found = { installed: false, betaKey: null, dll: null };
    for (const lib of libraries) {
        let acf = null;
        try {
            acf = readFile(path.join(lib, 'steamapps', `appmanifest_${LOSSLESS_STEAM_APPID}.acf`));
        } catch (err) {
            // not in this library (or no manifest) → try the default folder name
        }
        const installDir = (acf && parseInstallDir(acf)) || LOSSLESS_DEFAULT_INSTALLDIR;
        const dll = LOSSLESS_DLLS.map((name) => path.join(lib, 'steamapps', 'common', installDir, name)).find((p) => exists(p));
        if (!acf && !dll) continue;
        let real = dll || null;
        if (dll) { try { real = realpath(dll); } catch (err) { real = dll; } }
        found = { installed: true, betaKey: acf ? parseBetaKey(acf) : null, dll: real };
        if (dll) break; // a library with the DLL wins over a manifest-only one (an install in progress)
    }
    return found;
}

/** The user's Lossless Scaling DLL (real path) or `null` — `findLosslessInstall(…).dll`. */
function findLosslessDll(steamRoot, io = {}) {
    return findLosslessInstall(steamRoot, io).dll;
}

/**
 * Lossless Scaling's logo as the Steam client cached it (`appcache/librarycache/<appid>/logo.png`; older clients: flat
 * `<appid>_logo.png`) or `null` — the frame-generation cover badge shows the user's own copy; the repo never ships the logo (their brand).
 * @param {string} steamRoot @param {(p: string) => boolean} [exists]
 */
function findLosslessLogo(steamRoot, exists = fs.existsSync) {
    const cache = path.join(steamRoot, 'appcache', 'librarycache');
    const candidates = [path.join(cache, LOSSLESS_STEAM_APPID, 'logo.png'), path.join(cache, `${LOSSLESS_STEAM_APPID}_logo.png`)];
    return candidates.find((p) => exists(p)) || null;
}

/** A valid stored multiplier (one of `LSFG_MULTIPLIERS`) or `0` (= off). @param {unknown} v */
function normalizeMultiplier(v) {
    const n = Number(v);
    return LSFG_MULTIPLIERS.includes(n) ? n : 0;
}

/** A valid stored flow scale (one of `LSFG_FLOW_SCALES`) or `1` (= the default). @param {unknown} v */
function normalizeFlowScale(v) {
    const n = Number(v);
    return LSFG_FLOW_SCALES.includes(n) ? n : 1;
}

/**
 * `LSFGVK_FLOW_SCALE`'s value WITHOUT a decimal point: 0.75 → `75e-2`. The layer parses it with `stof`, which follows the GAME's
 * locale — a Qt emulator switches to the user's (hu_HU: decimal comma), where `0.75` reads as 0 and the layer refuses to start (no
 * frame generation at all). The exponent form reads the same in every locale (verified on the machine, lsfg-vk 2.0.0). Pure.
 * @param {number} flowScale
 */
function flowScaleEnvValue(flowScale) {
    return `${Math.round(flowScale * 100)}e-2`;
}

/**
 * The env-only lsfg-vk 2.x environment of a launch (`LSFGVK_ENV=1` — the conf.toml profiles are not consulted). Empty object when off.
 * The DLL path is passed explicitly: a flatpak sandbox does not search the host's Steam folders on its own. The flow scale only when
 * it is not the default.
 * @param {{ multiplier: unknown, performance?: boolean, dllPath?: string|null, flowScale?: unknown }} opts
 * @returns {Record<string, string>}
 */
function frameGenEnv({ multiplier, performance = false, dllPath = null, flowScale = 1 }) {
    const n = normalizeMultiplier(multiplier);
    if (!n) return {};
    /** @type {Record<string, string>} */
    const env = { LSFGVK_ENV: '1', LSFGVK_MULTIPLIER: String(n) };
    if (performance) env.LSFGVK_PERFORMANCE_MODE = '1';
    const flow = normalizeFlowScale(flowScale);
    if (flow !== 1) env.LSFGVK_FLOW_SCALE = flowScaleEnvValue(flow);
    if (dllPath) env.LSFGVK_DLL_PATH = dllPath;
    return env;
}

/** The prefix of every env name `frameGenEnv` sets. */
const FRAME_GEN_ENV_PREFIX = 'LSFGVK_';

/**
 * Whether two env maps carry the same frame-generation setting (their `LSFGVK_*` entries, nothing else compared) — a launcher that
 * hands its own env to every game it starts (RecompLauncher) must not hand a game a setting it does not have (lib/ipc/launch-ipc.js). Pure.
 * @param {Record<string, string>|null|undefined} a @param {Record<string, string>|null|undefined} b
 */
function sameFrameGenEnv(a, b) {
    const pick = (env) => Object.entries(env || {}).filter(([k]) => k.startsWith(FRAME_GEN_ENV_PREFIX)).map(([k, v]) => `${k}=${v}`).sort();
    const x = pick(a);
    const y = pick(b);
    return x.length === y.length && x.every((e, i) => e === y[i]);
}

module.exports = {
    LSFG_MULTIPLIERS, LSFG_FLOW_SCALES, LOSSLESS_STEAM_APPID, LOSSLESS_DLLS, LAYER_MANIFESTS,
    implicitLayerDirs, detectLayer, parseInstallDir, parseBetaKey, findLosslessInstall, findLosslessDll, findLosslessLogo, normalizeMultiplier,
    normalizeFlowScale, flowScaleEnvValue, frameGenEnv, FRAME_GEN_ENV_PREFIX, sameFrameGenEnv,
};
