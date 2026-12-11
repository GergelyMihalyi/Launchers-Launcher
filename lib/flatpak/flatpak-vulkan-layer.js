// @ts-check
'use strict';

// One flatpak Vulkan-layer extension (`org.freedesktop.Platform.VulkanLayer.<name>` — lsfg-vk, MangoHud): the branch an app's runtime
// expects (its pure metadata parser too), whether it is installed, and its `flatpak install --user`. Background: docs/dev/frame-gen.md#flatpak

const { execFileAsync } = require('../exec.js');
const { checkParsed } = require('../host-deps/format-drift.js');
const { runFlatpak, FLATPAK_QUERY_TIMEOUT_MS, FLATPAK_REMOTE_TIMEOUT_MS, FLATPAK_INSTALL_TIMEOUT_MS } = require('./flatpak-cli.js');
const { flatpakErrorLine } = require('./flatpak-parse.js');
const { createSingleFlight } = require('../single-flight.js');

const VULKAN_LAYER_POINT = 'org.freedesktop.Platform.VulkanLayer';
const LAYER_QUERY_OPTS = { timeout: FLATPAK_QUERY_TIMEOUT_MS, env: { ...process.env, LC_ALL: 'C' } };

/**
 * The branch of the `org.freedesktop.Platform.VulkanLayer` extension point from a runtime's `flatpak info --show-metadata` output
 * (`version = 25.08`, or the first of `versions = a;b`), else `null`. Spacing around `=` varies between runtimes.
 * @param {string} metadata
 * @returns {string|null}
 */
function parseVulkanLayerBranch(metadata) {
    let inSection = false;
    for (const raw of String(metadata).split('\n')) {
        const line = raw.trim();
        if (line.startsWith('[')) { inSection = line === `[Extension ${VULKAN_LAYER_POINT}]`; continue; }
        if (!inSection) continue;
        const m = /^versions?\s*=\s*([^;\s]+)/.exec(line);
        if (m) return m[1];
    }
    return null;
}

/** `checkParsed`-friendly form (an array: 1 item if the branch was found). @param {string} metadata */
function parseVulkanLayerBranches(metadata) {
    const b = parseVulkanLayerBranch(metadata);
    return b ? [b] : [];
}

/** A sane flatpak branch (`25.08`, `6.10`, `stable`) — it goes into a `flatpak install` argument. @param {unknown} v */
function isFlatpakBranch(v) {
    return typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(v);
}

/**
 * `appId → the VulkanLayer branch its runtime expects` (or null: unknown runtime; THROWS when a query fails). One `--show-runtime` per
 * app at a time (the MangoHud and the frame-gen row of a game's details ask together), and a runtime's metadata read once — the
 * extension point of a runtime ref does not change; an app update to another runtime is a new ref.
 * @param {(file: string, args: string[], opts?: any) => Promise<{ stdout: string }>} exec
 * @returns {(appId: string) => Promise<string|null>}
 */
function createBranchResolver(exec) {
    const flights = createSingleFlight();
    /** @type {Map<string, string|null>} runtime ref → its VulkanLayer branch */
    const byRuntime = new Map();

    /** @param {string} appId */
    async function resolve(appId) {
        const { stdout: runtime } = await exec('flatpak', ['info', '--show-runtime', appId], LAYER_QUERY_OPTS);
        const runtimeRef = String(runtime).trim();
        if (!runtimeRef) return null;
        const known = byRuntime.get(runtimeRef);
        if (known !== undefined) return known;
        const { stdout } = await exec('flatpak', ['info', '--show-metadata', runtimeRef], LAYER_QUERY_OPTS);
        const branches = parseVulkanLayerBranches(stdout);
        checkParsed('flatpak-runtime-metadata', stdout, branches.length);
        const branch = branches[0] || null;
        byRuntime.set(runtimeRef, branch);
        return branch;
    }
    return (appId) => flights.run(appId, () => resolve(appId));
}

// The live resolver, shared by every extension (MangoHud + lsfg-vk); an injected `exec` (tests) gets its own.
const sharedBranchFor = createBranchResolver(execFileAsync);

/**
 * One Vulkan-layer extension (`org.freedesktop.Platform.VulkanLayer.<name>`) for flatpak apps: the branch an app's RUNTIME expects
 * (read from the runtime's metadata — a KDE 6.10 runtime wants 25.08, not its own version), whether it is installed, and its
 * `flatpak install --user`. Background: docs/dev/frame-gen.md#flatpak
 * @param {Object} deps
 * @param {string} deps.extension the full extension id
 * @param {string} deps.tag the log prefix (`frame-gen`, `mangohud`)
 * @param {(file: string, args: string[], opts?: any) => Promise<{ stdout: string }>} [deps.exec]
 * @param {typeof runFlatpak} [deps.run]
 * @param {(msg: string) => void} [deps.log]
 */
function createVulkanLayerExtension({ extension, tag, exec = execFileAsync, run = runFlatpak, log = () => {} }) {
    /** @param {string} branch */
    const ref = (branch) => `${extension}//${branch}`;

    /** The VulkanLayer branch the app's runtime expects, or `null` (unknown runtime). THROWS when a query fails. */
    const branchFor = exec === execFileAsync ? sharedBranchFor : createBranchResolver(exec);

    /** Is the extension installed on the branch (user OR system installation). @param {string} branch */
    async function installed(branch) {
        try {
            await exec('flatpak', ['info', ref(branch)], LAYER_QUERY_OPTS);
            return true;
        } catch (err) {
            return false;
        }
    }

    /**
     * `flatpak install --user` of the extension on the branch (the flathub --user remote is added first, idempotent).
     * @param {string} branch
     * @returns {Promise<{ ok: boolean, error?: string }>}
     */
    async function install(branch) {
        if (!isFlatpakBranch(branch)) return { ok: false, error: 'invalid branch' };
        log(`[${tag}] installing ${ref(branch)}`);
        await run(['remote-add', '--user', '--if-not-exists', 'flathub', 'https://dl.flathub.org/repo/flathub.flatpakrepo'], null, FLATPAK_REMOTE_TIMEOUT_MS);
        const res = await run(['install', '--user', '--noninteractive', 'flathub', ref(branch)], null, FLATPAK_INSTALL_TIMEOUT_MS);
        if (res.code === 0) {
            log(`[${tag}] installed ${ref(branch)}`);
            return { ok: true };
        }
        const error = res.timedOut ? 'timeout' : (flatpakErrorLine(res.out) || `exit code ${res.code}`);
        log(`[${tag}] install FAILED: ${ref(branch)} — ${error}`);
        return { ok: false, error };
    }

    return { ref, branchFor, installed, install };
}

module.exports = { parseVulkanLayerBranch, parseVulkanLayerBranches, isFlatpakBranch, createVulkanLayerExtension };
