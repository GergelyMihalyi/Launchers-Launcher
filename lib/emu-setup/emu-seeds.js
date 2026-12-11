// @ts-check
'use strict';

// Writes the starting config of an emulator right before its FIRST launch from the launcher — ONLY when its config file does not exist
// yet (user decision 2026-12-06: the user's own config is never touched). The BIOS folder is copied first, so the PCSX2 config can name
// its BIOS. One table row per emulator. Background: docs/dev/emu-setup.md#starting-configs

const fs = require('fs');
const path = require('path');
const { duckstationSeed, pcsx2Seed } = require('./emu-seed-templates.js');
const { romRootDirsFor } = require('./rom-root.js');
const { inspectRomRoot } = require('./rom-root-probe.js');
const { importBios } = require('./bios-import.js');
const { pcsx2BiosDir } = require('./bios-targets.js');
const { ps2RomVer } = require('./bios-catalog.js');
const { withTimeout } = require('../exec.js');
const { EMU_SEED_TIMEOUT_MS } = require('../timings.js');

/**
 * @typedef {Object} SeedDef
 * @property {(roots: Record<string, () => string>) => string} file the config file the emulator creates on its first start
 * @property {(ctx: { gameDirs: string[], bios?: string | null }) => string} build the starting config's text
 * @property {boolean} [ps2Bios] the config names its BIOS (PCSX2)
 */

/** @type {Record<string, SeedDef>} */
const EMU_SEEDS = {
    duckstation: { file: (r) => path.join(r.duckstation(), 'settings.ini'), build: duckstationSeed },
    pcsx2: { file: (r) => path.join(r.pcsx2(), 'inis', 'PCSX2.ini'), build: pcsx2Seed, ps2Bios: true },
};

/**
 * The newest PS2 BIOS (by its ROMVER) of the emulator's own folder — its file name, or null.
 * @param {string} dir @param {import('./bios-import.js').BiosFolderScan} scanFolder
 */
async function newestPs2Bios(dir, scanFolder) {
    let best = null;
    for (const { file, match } of await scanFolder(dir)) {
        if (match.system !== 'ps2' || path.dirname(file) !== dir) continue;
        const ver = ps2RomVer(await fs.promises.readFile(file).catch(() => Buffer.alloc(0)));
        const v = ver ? Number(ver.version) : 0;
        if (!best || v > best.v) best = { name: path.basename(file), v };
    }
    return best ? best.name : null;
}

/**
 * @param {Object} deps
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} deps.config
 * @param {Record<string, () => string>} deps.roots the emulators' variant-aware roots
 * @param {() => string[]} deps.getAddedIds the added launchers' ids
 * @param {(msg: string) => void} deps.log
 * @param {import('./bios-import.js').BiosFolderScan} deps.scanUserBios the user's BIOS folder (in the game folder), walked in the scan child
 * @param {import('./bios-import.js').BiosFolderScan} deps.scanOwnBios an emulator's own BIOS folder, walked in the scan child's rom lane
 */
function createEmuSeeder(deps) {
    const { config, roots, getAddedIds, log, scanUserBios, scanOwnBios } = deps;

    /** @param {string} id */
    function configExists(id) {
        try {
            return fs.existsSync(EMU_SEEDS[id].file(roots));
        } catch (err) {
            return true; // an unknown root: treat it as "the user's" — never write blindly
        }
    }

    /** Would the emulator get its starting config now (it has a seed and no config file yet). @param {string} id */
    const needsSeed = (id) => !!EMU_SEEDS[id] && !configExists(id);

    /**
     * Writes the starting config if the emulator has none yet. Never throws.
     * @param {string} id
     * @returns {Promise<{ seeded: boolean, file?: string }>}
     */
    async function seedIfMissing(id) {
        const def = EMU_SEEDS[id];
        if (!def || !needsSeed(id)) return { seeded: false };
        const run = async () => {
            const file = def.file(roots);
            const romRoot = config.get('romRoot', '') || '';
            // the game folder looked at out of process (it may be a sleeping NAS); no answer → the config names no game folder
            const layout = await inspectRomRoot(romRoot, config.get('biosDir', '') || '');
            // an unreachable game folder (a sleeping NAS) → its BIOS folder is not even asked
            const biosDir = layout.ok ? layout.biosDir : '';
            if (biosDir) {
                await importBios({ biosDir, addedIds: getAddedIds(), roots, log, scanFolder: scanUserBios })
                    .catch((err) => log(`[emu-setup] BIOS copy: ${err.message}`));
            }
            const bios = def.ps2Bios ? await newestPs2Bios(pcsx2BiosDir(roots.pcsx2()), scanOwnBios) : null;
            const text = def.build({ gameDirs: romRootDirsFor(id, romRoot).filter((d) => layout.dirs.has(d)), bios });
            await fs.promises.mkdir(path.dirname(file), { recursive: true });
            await fs.promises.writeFile(file, text, { flag: 'wx' }); // 'wx': an emulator that started meanwhile keeps its own file
            config.set('emuSeeds', { ...(config.get('emuSeeds', {}) || {}), [id]: { at: new Date().toISOString(), file } });
            log(`[emu-setup] starting config written: ${id} → ${file}${bios ? ` (BIOS ${bios})` : ''}`);
            return { seeded: true, file };
        };
        try {
            return await withTimeout(run(), EMU_SEED_TIMEOUT_MS, `${id} starting config`);
        } catch (err) {
            log(`[emu-setup] starting config skipped (${id}): ${err.message}`);
            return { seeded: false };
        }
    }

    /** The emulators' starting-config state for the checklist: `seeded` (by the launcher) / `own` (the user's) / `pending`. */
    function seedStates() {
        const seeds = config.get('emuSeeds', {}) || {};
        /** @type {Record<string, 'seeded' | 'own' | 'pending'>} */
        const out = {};
        for (const id of Object.keys(EMU_SEEDS)) out[id] = seeds[id] ? 'seeded' : (configExists(id) ? 'own' : 'pending');
        return out;
    }

    return { seedIfMissing, needsSeed, seedStates };
}

module.exports = { createEmuSeeder, EMU_SEEDS, newestPs2Bios };
