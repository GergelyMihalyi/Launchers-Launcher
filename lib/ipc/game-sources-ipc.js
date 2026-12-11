// @ts-check
'use strict';

// SETTINGS of the game sources: the custom ROM-folder sources (`customGameSources`), the manual melonDS ROM folders
// (`melondsRomDirs` + their flatpak sandbox grants), and the generic folder browser (`browse-dir` — for the ROM folder /
// backup target / manual launcher folder pickers). Loading the lists stays in games-ipc; after a source change
// `invalidateGameSource(id)` clears the matching cache. Plus the sandbox visibility of the flatpak emulators' ROM folders
// (`get-rom-access` — informational only).

const os = require('os');
const customRoms = require('../launchers/custom-roms-library.js');
const dirBrowse = require('../dir-browse.js');
const { listSubdirsOutOfProcess } = require('../dir-list-probe.js');
const { createRomAccessChecker } = require('../launchers/rom-access.js');
const { createFlatpakGrants } = require('../launchers/flatpak-grants.js');
const { MELONDS_FLATPAK_ID } = require('../launchers/melonds-library.js');
const { requireDeps } = require('./require-deps.js');
const { str, plainObject, flatpakAppId, arrayOf, PATH_MAX } = require('../validate.js');

/** The most manual melonDS ROM folders kept. */
const MELONDS_ROM_DIRS_MAX = 32;

/**
 * The renderer's melonDS folder list, normalized: absolute paths only (≤ PATH_MAX), de-duplicated, at most `MELONDS_ROM_DIRS_MAX`. Pure.
 * @param {unknown} dirs @returns {string[]}
 */
function cleanMelondsRomDirs(dirs) {
    const abs = arrayOf(dirs, (d) => {
        const s = str(d, PATH_MAX);
        return s && s.startsWith('/') && !s.includes('\0') ? s : null;
    }, MELONDS_ROM_DIRS_MAX);
    return [...new Set(abs)];
}

/**
 * @param {Object} deps
 * @param {Object} deps.config
 * @param {(msg: string) => void} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {Record<string, any>} deps.emulatorSources descriptor of the registry emulators (the ROM access check)
 * @param {(id: string) => void} deps.invalidateGameSource the source cache invalidator (lib/games/game-loaders.js)
 * @param {() => Array<{ id: string }>} [deps.getLaunchers] the added launchers (a custom ROM source can only be
 *   assigned to an existing launcher; the ROM access check looks at the flatpak-variant ones)
 * @param {Record<string, any>} deps.workerScans the worker-scan TTL caches (`romDirs` — the ROM folders + realpath)
 * @param {(appId: string) => Promise<string[]|null>} [deps.readFlatpakFilesystems] for tests
 * @param {(file: string, args: string[], opts?: any) => Promise<any>} [deps.exec] for the `flatpak override` call (tests)
 */
function createGameSourcesHandlers(deps) {
    const {
        config, log, sendToRenderer, emulatorSources, invalidateGameSource, workerScans,
        getLaunchers = () => [], readFlatpakFilesystems, exec,
    } = deps;
    requireDeps(deps, ['config', 'log', 'sendToRenderer', 'emulatorSources', 'invalidateGameSource', 'workerScans'], 'createGameSourcesHandlers');

    const romAccess = createRomAccessChecker({
        emulatorSources, getLaunchers, log,
        loadRomDirs: (id, args) => workerScans.romDirs(id, ...args),
        invalidateRomDirs: () => workerScans.romDirs.invalidate(),
        ...(readFlatpakFilesystems ? { readFilesystems: readFlatpakFilesystems } : {}),
    });

    // Record of the flatpak permissions granted by the launcher (`flatpakGrants`) — the confirmed
    // "Grant access" and the melonDS ROM folders' grants.
    const grants = createFlatpakGrants({ config, log, ...(exec ? { exec } : {}) });

    // The melonDS flatpak runs with `filesystems=home`: a manual ROM folder OUTSIDE `$HOME` is visible to the scan but not to melonDS →
    // granted through the SAME gate as a confirmed grant (`grants.grant`: a narrow, non-system folder — `isSafeGrantDir`) while the
    // ADDED melonDS is the flatpak variant (a native one needs none), revoked only if the launcher granted it. `prev = []` at startup
    // (a hand-edited config / a variant switched since — the grant is idempotent). Best effort, never throws.
    // Background: docs/dev/launchers/melonds.md
    /** @param {string[]} prev @param {string[]} next */
    async function syncMelondsGrants(prev, next) {
        const outside = (/** @type {string[]} */ dirs) => dirs.filter((d) => !dirBrowse.isInsideDir(d, os.homedir()));
        const flatpakVariant = getLaunchers().some((l) => l && l.id === 'melonds' && /** @type {any} */ (l).cmd === 'flatpak');
        try {
            for (const dir of flatpakVariant ? outside(next).filter((d) => !prev.includes(d)) : []) {
                const res = await grants.grant(MELONDS_FLATPAK_ID, dir);
                if (!res.ok) log(`melonDS ROM folder not granted to the flatpak sandbox (${dir}): ${res.reason}`);
            }
            for (const dir of outside(prev).filter((d) => !next.includes(d))) {
                if (grants.has(MELONDS_FLATPAK_ID, dir)) await grants.revoke(MELONDS_FLATPAK_ID, dir);
            }
        } catch (err) {
            log(`melonDS flatpak sandbox sync error: ${err.message}`);
        }
        romAccess.invalidate(); // the grant changes the visibility too
    }

    // `{ ok, items: [{ appId, path, at }] }` — the permissions granted by the launcher.
    function listRomGrants() {
        return { ok: true, items: grants.list() };
    }

    // `{ appId, dir }` → grant access. ONLY for an (app, folder) pair the fresh check now reports as "not visible" —
    // the renderer cannot request an arbitrary folder. `{ ok, reason? }`.
    async function grantRomAccess(payload) {
        if (!plainObject(payload)) return { ok: false, reason: 'invalid request' };
        const appId = flatpakAppId(payload.appId);
        const dir = str(payload.dir, PATH_MAX);
        if (!appId || !dir) return { ok: false, reason: 'invalid request' };
        const check = await romAccess.check({ refresh: true });
        if (!check.ok || !check.items.some((it) => it.appId === appId && it.dir === dir && !it.visible)) {
            return { ok: false, reason: 'the folder is not among the folders the sandbox cannot see' };
        }
        const res = await grants.grant(appId, dir);
        romAccess.invalidate();
        return res;
    }

    // `{ appId, dir }` → revoke a permission granted by the launcher. `{ ok, reason? }`.
    async function revokeRomAccess(payload) {
        if (!plainObject(payload)) return { ok: false, reason: 'invalid request' };
        const appId = flatpakAppId(payload.appId);
        const dir = str(payload.dir, PATH_MAX);
        if (!appId || !dir) return { ok: false, reason: 'invalid request' };
        const res = await grants.revoke(appId, dir);
        romAccess.invalidate();
        return res;
    }

    // `{ refresh? }` → `{ ok, items: [{ source, name, appId, dir, visible }] }` (only the added flatpak emulators).
    function getRomAccess(payload) {
        return romAccess.check({ refresh: !!(payload && payload.refresh) });
    }

    function getCustomGameSources() {
        return { ok: true, sources: customRoms.readCustomGameSources(config) };
    }

    // `{ launcherId, dirs, exts, argsTemplate }` → save (normalized); `{ launcherId, remove: true }` → delete.
    // The launcher must exist. `{ ok, sources, reason? }`.
    function setCustomGameSource(payload) {
        if (!plainObject(payload)) return { ok: false, reason: 'invalid request', sources: customRoms.readCustomGameSources(config) };
        const launcherId = str(payload.launcherId);
        if (!launcherId || !getLaunchers().some((l) => l.id === launcherId)) return { ok: false, reason: 'unknown launcher', sources: customRoms.readCustomGameSources(config) };
        const rest = customRoms.readCustomGameSources(config).filter((s) => s.launcherId !== launcherId);
        let next = rest;
        if (!payload.remove) {
            const src = customRoms.normalizeCustomGameSource(payload);
            if (!src) return { ok: false, reason: 'invalid folder / extension', sources: customRoms.readCustomGameSources(config) };
            next = [...rest, src];
        }
        try {
            config.set('customGameSources', next);
        } catch (err) {
            log(`customGameSources save error: ${err.message}`);
            return { ok: false, reason: err.message, sources: customRoms.readCustomGameSources(config) };
        }
        invalidateGameSource('custom');
        log(`Custom ROM source ${payload.remove ? 'removed' : 'saved'}: ${launcherId}`);
        return { ok: true, sources: next };
    }

    function getMelondsRomDirs() {
        return config.get('melondsRomDirs', []);
    }

    // The list → config (normalized: `cleanMelondsRomDirs`), then the flatpak grants follow it (`syncMelondsGrants`).
    function setMelondsRomDirs(dirs) {
        try {
            const prev = cleanMelondsRomDirs(config.get('melondsRomDirs', []));
            const next = cleanMelondsRomDirs(dirs);
            config.set('melondsRomDirs', next);
            romAccess.invalidate();
            syncMelondsGrants(prev, next).catch(() => {});
            sendToRenderer('melonds-rom-dirs-changed', { dirs: next, ok: true });
        } catch (err) {
            log(`melondsRomDirs save error: ${err.message}`);
            sendToRenderer('melonds-rom-dirs-changed', { dirs: config.get('melondsRomDirs', []), ok: false });
        }
    }

    // Generic folder browser, listed OUT of the main process (the folder may be a sleeping NAS: lib/dir-list-probe.js). Nonexistent /
    // unreadable / unanswering folder → `ok: false`, never rejects.
    async function browseDir(dirPath) {
        const target = typeof dirPath === 'string' && dirPath ? dirPath.slice(0, PATH_MAX) : os.homedir();
        const res = await listSubdirsOutOfProcess(target);
        if (!res.ok) log(`browse-dir: not a readable folder or no answer in time (${target})`);
        return res;
    }

    // For the emulator setup's game folder (lib/ipc/emu-setup-ipc.js): the access check and a grant the main process decided on.
    const romAccessCheck = (opts) => romAccess.check(opts || {});
    async function grantDir(appId, dir) {
        const res = await grants.grant(appId, dir);
        romAccess.invalidate();
        return res;
    }

    // The startup step (main.js, after whenReady): the grants of the folders already in the config.
    const syncMelondsGrantsAtStartup = () => syncMelondsGrants([], cleanMelondsRomDirs(config.get('melondsRomDirs', [])));

    return {
        getCustomGameSources, setCustomGameSource, getMelondsRomDirs, setMelondsRomDirs, browseDir, getRomAccess, listRomGrants, grantRomAccess,
        revokeRomAccess, romAccessCheck, grantDir, syncMelondsGrantsAtStartup,
    };
}

/**
 * @param {Parameters<typeof createGameSourcesHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerGameSourcesIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerGameSourcesIpc');
    const h = createGameSourcesHandlers(deps);
    ipcMain.handle('get-custom-game-sources', () => h.getCustomGameSources());
    ipcMain.handle('set-custom-game-source', (event, payload) => h.setCustomGameSource(payload));
    ipcMain.handle('get-melonds-rom-dirs', () => h.getMelondsRomDirs());
    ipcMain.on('set-melonds-rom-dirs', (event, dirs) => h.setMelondsRomDirs(dirs));
    ipcMain.handle('browse-dir', (event, dirPath) => h.browseDir(dirPath));
    ipcMain.handle('get-rom-access', (event, payload) => h.getRomAccess(payload));
    ipcMain.handle('list-rom-grants', () => h.listRomGrants());
    ipcMain.handle('grant-rom-access', (event, payload) => h.grantRomAccess(payload));
    ipcMain.handle('revoke-rom-access', (event, payload) => h.revokeRomAccess(payload));
    return h;
}

module.exports = { createGameSourcesHandlers, registerGameSourcesIpc, cleanMelondsRomDirs };
