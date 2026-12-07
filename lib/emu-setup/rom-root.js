// @ts-check
'use strict';

// The game folder (`romRoot` key): its default / suggested place, its BIOS folder, the per-emulator system folders under it, creating
// the ES-DE layout, and the plan of the flatpak permissions it needs. Background: docs/dev/emu-setup.md#the-game-folder

const fs = require('fs');
const os = require('os');
const path = require('path');
const { EMU_SYSTEMS, BIOS_FOLDER, foldersForEmulator } = require('./emu-systems.js');
const { isSafeGrantDir } = require('../launchers/flatpak-grants.js');
const { isInsideDir } = require('../dir-browse.js');

/**
 * The game folders other frontends already made, in suggestion order (ES-DE, EmuDeck, RetroDECK) — the first existing one is offered, so
 * a collection of theirs is picked up with one choice. The first entry is the default for a new folder.
 * @param {string} [home]
 */
function knownRomRoots(home = os.homedir()) {
    return [path.join(home, 'ROMs'), path.join(home, 'Emulation', 'roms'), path.join(home, 'retrodeck', 'roms')];
}

/** @param {string} dir */
function isDir(dir) {
    try {
        return fs.statSync(dir).isDirectory();
    } catch (err) {
        return false;
    }
}

/**
 * The folder the wizard / Settings offer first: an existing known layout, else the default (`~/ROMs`).
 * @param {string} [home]
 * @returns {{ path: string, exists: boolean }}
 */
function suggestedRomRoot(home = os.homedir()) {
    const roots = knownRomRoots(home);
    const found = roots.find(isDir);
    return found ? { path: found, exists: true } : { path: roots[0], exists: false };
}

/**
 * Is the path usable as the game folder: the same rule as a flatpak permission (absolute, normalized, not a system folder, not `$HOME`
 * itself, at least two levels deep) — the folder is granted to the flatpak emulators anyway.
 * @param {unknown} dir @param {string} [home]
 * @returns {string | null}
 */
function validRomRoot(dir, home = os.homedir()) {
    return isSafeGrantDir(dir, home);
}

/**
 * The BIOS folder: the chosen one (`biosDir`), else the EmuDeck / RetroDECK sibling (`<…>/roms` → `<…>/bios`, when it exists), else
 * `<game folder>/bios`. Empty when there is no game folder and no chosen BIOS folder.
 * @param {string} root @param {string} [chosen]
 */
function biosDirFor(root, chosen) {
    if (typeof chosen === 'string' && chosen) return chosen;
    if (typeof root !== 'string' || !root) return '';
    if (path.basename(root) === 'roms') {
        const sibling = path.join(path.dirname(root), BIOS_FOLDER);
        if (isDir(sibling)) return sibling;
    }
    return path.join(root, BIOS_FOLDER);
}

/**
 * The system folders of the game folder an emulator reads (whether they exist or not — the library's `readGameDirs` filters).
 * @param {string} emulatorId @param {string} root
 * @returns {string[]}
 */
function romRootDirsFor(emulatorId, root) {
    if (typeof root !== 'string' || !root) return [];
    return foldersForEmulator(emulatorId).map((f) => path.join(root, f));
}

/**
 * Creates the game folder with every system folder of the table + the BIOS folder (existing ones are left alone).
 * @param {string} root @param {string} biosDir
 * @returns {{ ok: boolean, created: number, error?: string }}
 */
function createRomRoot(root, biosDir) {
    let created = 0;
    try {
        for (const dir of [root, ...EMU_SYSTEMS.map((s) => path.join(root, s.folder)), biosDir].filter(Boolean)) {
            if (isDir(dir)) continue;
            fs.mkdirSync(dir, { recursive: true });
            created += 1;
        }
        return { ok: true, created };
    } catch (err) {
        return { ok: false, created, error: err.message };
    }
}

/**
 * Which folders to grant to which flatpak app, from the ROM-access check's NOT visible items: one permission for the whole game folder
 * per app (its real path — a symlinked game folder needs its target), plus one per system folder that points outside it.
 * Folders outside the game folder (the emulator's own list) are left to Settings → Launchers → ROM folder permissions.
 * @param {Array<{ appId: string, dir: string, real?: string|null, visible: boolean }>} items the ROM-access check's items
 * @param {string} root the game folder @param {string} realRoot its real path
 * @returns {Array<{ appId: string, dir: string }>}
 */
function planRootGrants(items, root, realRoot) {
    const out = [];
    const seen = new Set();
    const add = (appId, dir) => {
        const key = `${appId}\n${dir}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.push({ appId, dir });
    };
    if (!root || !realRoot) return out;
    for (const it of Array.isArray(items) ? items : []) {
        if (!it || it.visible || !it.appId || typeof it.dir !== 'string') continue;
        const real = it.real || it.dir;
        const underRoot = isInsideDir(it.dir, root) || isInsideDir(real, realRoot);
        if (!underRoot) continue;
        // inside the game folder's real tree → one permission for the whole (real) game folder; a system folder symlinked out of it → its target
        add(it.appId, isInsideDir(real, realRoot) || real === it.dir ? realRoot : real);
    }
    return out;
}

/**
 * The number of (non-hidden) entries of every system folder of the game folder — the checklist's "N files" (one `readdir` per folder,
 * no walk; a missing folder → no entry).
 * @param {string} root
 * @returns {Promise<Record<string, number>>}
 */
async function folderEntryCounts(root) {
    /** @type {Record<string, number>} */
    const out = {};
    if (!root) return out;
    await Promise.all(EMU_SYSTEMS.map(async (s) => {
        try {
            out[s.folder] = (await fs.promises.readdir(path.join(root, s.folder))).filter((n) => !n.startsWith('.')).length;
        } catch (err) { /* missing folder */ }
    }));
    return out;
}

/** The real path of a folder (a symlinked game folder), or the folder itself. @param {string} dir */
function realDir(dir) {
    try {
        return fs.realpathSync.native(dir);
    } catch (err) {
        return dir;
    }
}

module.exports = {
    knownRomRoots, suggestedRomRoot, validRomRoot, biosDirFor, romRootDirsFor, createRomRoot, planRootGrants, realDir, folderEntryCounts,
};
