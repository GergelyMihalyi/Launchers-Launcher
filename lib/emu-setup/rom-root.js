// @ts-check
'use strict';

// The game folder (`romRoot` key) as pure rules: its default / suggested place, its BIOS folder, the per-emulator system folders under
// it, the missing ES-DE folders, and the plan of the flatpak permissions it needs — what is on the disk is asked out of process
// (lib/emu-setup/rom-root-probe.js). Background: docs/dev/emu-setup.md#the-game-folder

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

/**
 * The folder the wizard / Settings offer first: an existing known layout, else the default (`~/ROMs`).
 * @param {(dir: string) => boolean} isThere which known folder is there (lib/emu-setup/rom-root-probe.js looked) @param {string} [home]
 * @returns {{ path: string, exists: boolean }}
 */
function suggestedRomRoot(isThere, home = os.homedir()) {
    const roots = knownRomRoots(home);
    const found = roots.find(isThere);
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

/** The EmuDeck / RetroDECK BIOS folder beside a `<…>/roms` game folder (whether it is there or not), else ''. @param {string} root */
function biosSiblingOf(root) {
    return typeof root === 'string' && root && path.basename(root) === 'roms' ? path.join(path.dirname(root), BIOS_FOLDER) : '';
}

/**
 * The BIOS folder: the chosen one (`biosDir`), else the EmuDeck / RetroDECK sibling (when it is there), else `<game folder>/bios`.
 * Empty when there is no game folder and no chosen BIOS folder.
 * @param {string} root @param {string} chosen @param {boolean} siblingExists is `biosSiblingOf(root)` there (asked out of process)
 */
function biosDirFor(root, chosen, siblingExists) {
    if (typeof chosen === 'string' && chosen) return chosen;
    if (typeof root !== 'string' || !root) return '';
    return siblingExists && biosSiblingOf(root) ? biosSiblingOf(root) : path.join(root, BIOS_FOLDER);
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
 * The folders of the ES-DE layout still missing: the game folder, every system folder of the table, the BIOS folder.
 * @param {string} root @param {string} biosDir @param {Set<string>} existing the folders that are there (the probe's `dirs`)
 * @returns {string[]}
 */
function missingLayoutDirs(root, biosDir, existing) {
    return [root, ...EMU_SYSTEMS.map((s) => path.join(root, s.folder)), biosDir].filter((d) => d && !existing.has(d));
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

module.exports = {
    knownRomRoots, suggestedRomRoot, validRomRoot, biosSiblingOf, biosDirFor, romRootDirsFor, missingLayoutDirs, planRootGrants,
};
