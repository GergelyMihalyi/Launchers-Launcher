// @ts-check
'use strict';

// The game folder's system table: an ES-DE / EmuDeck folder name per system, the standalone emulators that read it, and the
// libretro system name RetroArch scans it as. Data + pure lookups only. Background: docs/dev/emu-setup.md#the-game-folder

/**
 * @typedef {Object} EmuSystem
 * @property {string} folder the ES-DE / EmuDeck folder name under the game folder
 * @property {string[]} emulators the standalone emulators (registry ids) that read the folder
 * @property {string} [libretro] RetroArch's system (= playlist / database) name — RetroArch scans the folder only when none of
 *   `emulators` is added (a standalone emulator wins, no duplicate list)
 */

/** @type {EmuSystem[]} */
const EMU_SYSTEMS = [
    { folder: 'psx', emulators: ['duckstation'], libretro: 'Sony - PlayStation' },
    { folder: 'ps2', emulators: ['pcsx2'] },
    { folder: 'psp', emulators: ['ppsspp'], libretro: 'Sony - PlayStation Portable' },
    { folder: 'gc', emulators: ['dolphin'] },
    { folder: 'wii', emulators: ['dolphin'] },
    { folder: 'wiiu', emulators: ['cemu'] },
    { folder: 'switch', emulators: ['ryujinx'] },
    { folder: 'nds', emulators: ['melonds'], libretro: 'Nintendo - Nintendo DS' },
    { folder: 'nes', emulators: [], libretro: 'Nintendo - Nintendo Entertainment System' },
    { folder: 'fds', emulators: [], libretro: 'Nintendo - Family Computer Disk System' },
    { folder: 'snes', emulators: [], libretro: 'Nintendo - Super Nintendo Entertainment System' },
    { folder: 'n64', emulators: [], libretro: 'Nintendo - Nintendo 64' },
    { folder: 'gb', emulators: [], libretro: 'Nintendo - Game Boy' },
    { folder: 'gbc', emulators: [], libretro: 'Nintendo - Game Boy Color' },
    { folder: 'gba', emulators: [], libretro: 'Nintendo - Game Boy Advance' },
    { folder: 'megadrive', emulators: [], libretro: 'Sega - Mega Drive - Genesis' },
    { folder: 'mastersystem', emulators: [], libretro: 'Sega - Master System - Mark III' },
    { folder: 'gamegear', emulators: [], libretro: 'Sega - Game Gear' },
    { folder: 'segacd', emulators: [], libretro: 'Sega - Mega-CD - Sega CD' },
    { folder: 'saturn', emulators: [], libretro: 'Sega - Saturn' },
    { folder: 'pcengine', emulators: [], libretro: 'NEC - PC Engine - TurboGrafx 16' },
    { folder: 'atari2600', emulators: [], libretro: 'Atari - 2600' },
];

/** The BIOS / firmware / key folder's name next to the system folders. */
const BIOS_FOLDER = 'bios';

/** The system folders an emulator reads. @param {string} emulatorId @returns {string[]} */
function foldersForEmulator(emulatorId) {
    return EMU_SYSTEMS.filter((s) => s.emulators.includes(emulatorId)).map((s) => s.folder);
}

/**
 * The systems RetroArch scans: those with a libretro name whose standalone emulators are all NOT added.
 * @param {Iterable<string>} addedIds the added launchers' ids
 * @returns {EmuSystem[]}
 */
function retroarchSystems(addedIds) {
    const added = new Set(addedIds);
    return EMU_SYSTEMS.filter((s) => s.libretro && !s.emulators.some((id) => added.has(id)));
}

/** The emulators that have at least one system folder (registry ids). */
const ROOT_EMULATOR_IDS = [...new Set(EMU_SYSTEMS.flatMap((s) => s.emulators))];

module.exports = { EMU_SYSTEMS, BIOS_FOLDER, foldersForEmulator, retroarchSystems, ROOT_EMULATOR_IDS };
