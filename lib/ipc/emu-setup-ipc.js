// @ts-check
'use strict';

// The emulator setup's IPC: the game folder (`romRoot`: create the ES-DE layout, grant it to the flatpak emulators, copy the BIOS
// folder, let RetroArch scan its systems), the BIOS folder (`biosDir`), the per-emulator checklist, and the starting config written
// before an emulator's first launch (`prepareEmulator`, called by the launch handlers). Background: docs/dev/emu-setup.md

const fs = require('fs');
const path = require('path');
const { requireDeps } = require('./require-deps.js');
const { str, PATH_MAX } = require('../validate.js');
const { isInsideDir, isDirectory } = require('../dir-browse.js');
const { ROOT_EMULATOR_IDS, retroarchSystems } = require('../emu-setup/emu-systems.js');
const {
    suggestedRomRoot, validRomRoot, biosDirFor, createRomRoot, planRootGrants, realDir, folderEntryCounts,
} = require('../emu-setup/rom-root.js');
const { importBios, biosStatus } = require('../emu-setup/bios-import.js');
const { createEmuSeeder } = require('../emu-setup/emu-seeds.js');
const { createRetroarchScanner, retroarchScanTargets } = require('../emu-setup/retroarch-scan.js');
const { buildEmuSetupStatus } = require('../emu-setup/emu-setup-status.js');
const { corePathForSystem } = require('../launchers/retroarch-library.js');

/**
 * @param {Object} deps
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} deps.config
 * @param {(msg: string) => void} deps.log
 * @param {(channel: string, payload?: unknown) => void} deps.sendToRenderer
 * @param {() => Array<{ id: string, name?: string, cmd?: string, args?: string[] }>} deps.getLaunchers the added launchers
 * @param {Record<string, any>} deps.emulatorSources the emulator descriptor (`.library`: the variant-aware roots)
 * @param {() => string} deps.retroarchConfigRoot
 * @param {(id: string) => void} deps.invalidateGameSource
 * @param {(opts?: { refresh?: boolean }) => Promise<{ ok: boolean, items: any[] }>} deps.romAccessCheck
 * @param {(appId: string, dir: string) => Promise<{ ok: boolean }>} deps.grantDir
 * @param {(file: string, args: string[], opts?: any) => Promise<any>} [deps.exec] for tests (RetroArch's scan)
 */
function createEmuSetupHandlers(deps) {
    requireDeps(deps, ['config', 'log', 'sendToRenderer', 'getLaunchers', 'emulatorSources', 'retroarchConfigRoot', 'invalidateGameSource',
        'romAccessCheck', 'grantDir'], 'createEmuSetupHandlers');
    const { config, log, sendToRenderer, getLaunchers, emulatorSources, retroarchConfigRoot, invalidateGameSource, romAccessCheck, grantDir } = deps;

    const lib = (id) => emulatorSources[id].library;
    /** @type {Record<string, () => string>} */
    const roots = {
        duckstation: () => lib('duckstation').duckstationConfigRoot(),
        pcsx2: () => lib('pcsx2').pcsx2ConfigRoot(),
        ryujinx: () => lib('ryujinx').ryujinxConfigRoot(),
        cemuData: () => lib('cemu').cemuDataRoot(),
        retroarch: () => retroarchConfigRoot(),
    };
    const addedIds = () => getLaunchers().map((l) => l.id);
    const romRoot = () => String(config.get('romRoot', '') || '');
    const biosDir = () => biosDirFor(romRoot(), String(config.get('biosDir', '') || ''));
    const seeder = createEmuSeeder({ config, roots, getAddedIds: addedIds, log });
    const scanner = createRetroarchScanner({ log, ...(deps.exec ? { exec: deps.exec } : {}) });

    function invalidateLists() {
        for (const id of [...ROOT_EMULATOR_IDS, 'retroSystems', 'retroAll']) {
            try { invalidateGameSource(id); } catch (err) { /* a source that is not in GAME_LOADERS */ }
        }
    }

    // One permission per flatpak emulator for the whole game folder (only where the sandbox cannot see it yet).
    async function grantRoot() {
        const root = romRoot();
        if (!root) return 0;
        const check = await romAccessCheck({ refresh: true });
        if (!check.ok) return 0;
        let granted = 0;
        for (const g of planRootGrants(check.items, root, realDir(root))) {
            if ((await grantDir(g.appId, g.dir)).ok) granted += 1;
        }
        return granted;
    }

    async function copyBios() {
        const dir = biosDir();
        if (!dir) return { ok: false, found: 0, copied: [], failed: 0 };
        return importBios({ biosDir: dir, addedIds: addedIds(), roots, log }).catch((err) => {
            log(`[emu-setup] BIOS copy: ${err.message}`);
            return { ok: false, found: 0, copied: [], failed: 1 };
        });
    }

    // RetroArch's own scan of the game folder's RetroArch systems, in the background → `emu-setup-changed` when done.
    function startRetroarchScan() {
        const ra = getLaunchers().find((l) => l.id === 'retroarch');
        const targets = ra ? retroarchScanTargets(romRoot(), addedIds()) : [];
        if (!ra || !targets.length) return false;
        scanner.scan(ra, targets)
            .then((res) => { invalidateLists(); sendToRenderer('emu-setup-changed', { retroarchScan: res }); })
            .catch((err) => log(`[emu-setup] RetroArch scan: ${err.message}`));
        return true;
    }

    // The game folder applied: its missing folders created (ES-DE layout), the flatpak emulators granted, the BIOS copied, RetroArch's
    // scan started. Idempotent — also after the wizard's batch install (the new emulators get their permission / scan then).
    async function applyRoot(dir) {
        const made = createRomRoot(dir, biosDirFor(dir, String(config.get('biosDir', '') || '')));
        if (!made.ok) return { ok: false, reason: made.error };
        if (romRoot() !== dir) config.set('romRoot', dir);
        invalidateLists();
        log(`[emu-setup] game folder: ${dir} (${made.created} folders created)`);
        const granted = await grantRoot();
        const bios = await copyBios();
        return { ok: true, created: made.created, granted, biosCopied: bios.copied.length, scanning: startRetroarchScan() };
    }

    /** `path` → the game folder (`romRoot`), applied. */
    async function setRomRoot(payload) {
        const dir = validRomRoot(str(payload, PATH_MAX));
        if (!dir) return { ok: false, reason: 'invalid folder' };
        return applyRoot(dir);
    }

    /** The current game folder applied again (after an emulator install). */
    function refreshEmuSetup() {
        const dir = romRoot();
        return dir ? applyRoot(dir) : Promise.resolve({ ok: false, reason: 'no game folder' });
    }

    /** `path` → the BIOS folder; `null` / '' → back to the default (next to / inside the game folder). */
    function setBiosDir(payload) {
        if (payload == null || payload === '') {
            config.set('biosDir', '');
            return { ok: true, biosDir: biosDir() };
        }
        const dir = str(payload, PATH_MAX);
        if (!dir || !path.isAbsolute(dir) || !isDirectory(dir)) return { ok: false, reason: 'invalid folder' };
        config.set('biosDir', path.resolve(dir));
        return { ok: true, biosDir: biosDir() };
    }

    async function importBiosNow() {
        const res = await copyBios();
        return { ok: res.ok, found: res.found, copied: res.copied.length, failed: res.failed };
    }

    function scanRetroarch() {
        return { ok: true, started: startRetroarchScan() };
    }

    /** The checklist + the folders. */
    async function getEmuSetup() {
        const root = romRoot();
        const launchers = getLaunchers();
        const ids = launchers.map((l) => l.id);
        const [counts, access, bios] = await Promise.all([
            folderEntryCounts(root),
            root ? romAccessCheck({}).catch(() => ({ ok: false, items: [] })) : Promise.resolve({ ok: true, items: [] }),
            biosStatus({ addedIds: ids, roots }).catch(() => ({})),
        ]);
        const realRoot = root ? realDir(root) : '';
        const unseen = root ? (access.items || []).filter((it) => !it.visible
            && (isInsideDir(it.dir, root) || isInsideDir(it.real || it.dir, realRoot))) : [];
        const retroSystems = ids.includes('retroarch') ? retroarchSystems(ids).map((s) => ({
            folder: s.folder, files: counts[s.folder] || 0, core: !!corePathForSystem(retroarchConfigRoot(), String(s.libretro)),
        })) : [];
        const ryujinxFirmware = ids.includes('ryujinx') ? hasEntries(path.join(roots.ryujinx(), 'bis', 'system', 'Contents', 'registered')) : null;
        return {
            ok: true, romRoot: root, suggested: suggestedRomRoot(), biosDir: biosDir(), biosDirCustom: !!config.get('biosDir', ''),
            scanning: scanner.isRunning(), emulatorIds: [...ROOT_EMULATOR_IDS, 'retroarch'], // the launchers the game folder serves
            emulators: buildEmuSetupStatus({
                launchers, romRoot: root, folderCounts: counts, unseen, bios, seeds: seeder.seedStates(), retroSystems, ryujinxFirmware,
            }),
        };
    }

    /**
     * Before a launch of the emulator (launcher card or game): its starting config if it has none yet — a Promise only then (never
     * rejects), else null, so the usual launch stays synchronous. @param {string} id @returns {Promise<void> | null}
     */
    function prepareEmulator(id) {
        if (!seeder.needsSeed(id)) return null;
        return seeder.seedIfMissing(id).then(() => {}, () => {});
    }

    return { getEmuSetup, setRomRoot, refreshEmuSetup, setBiosDir, importBiosNow, scanRetroarch, prepareEmulator };
}

/** @param {string} dir */
function hasEntries(dir) {
    try {
        return fs.readdirSync(dir).length > 0;
    } catch (err) {
        return false;
    }
}

/**
 * @param {Parameters<typeof createEmuSetupHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerEmuSetupIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerEmuSetupIpc');
    const h = createEmuSetupHandlers(deps);
    ipcMain.handle('get-emu-setup', () => h.getEmuSetup());
    ipcMain.handle('set-rom-root', (event, dir) => h.setRomRoot(dir));
    ipcMain.handle('refresh-emu-setup', () => h.refreshEmuSetup());
    ipcMain.handle('set-bios-dir', (event, dir) => h.setBiosDir(dir));
    ipcMain.handle('import-bios', () => h.importBiosNow());
    ipcMain.handle('scan-retroarch', () => h.scanRetroarch());
    return h;
}

module.exports = { createEmuSetupHandlers, registerEmuSetupIpc };
