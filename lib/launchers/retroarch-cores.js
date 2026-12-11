// @ts-check
'use strict';

// Which installed libretro core launches a RetroArch system: the fixed `SYSTEM_CORES` table (system → core file) checked on disk, then
// any installed core whose `.info` file names the system (one from RetroArch's own online updater). Background:
// docs/dev/launchers/retroarch.md

const fs = require('fs');
const os = require('os');
const path = require('path');
const { flatpakAppFilesDirs } = require('../xdg.js');
const { RETROARCH_FLATPAK_ID } = require('./retroarch-library.js');

// System name (the `.lpl` file name without extension) → file name of the INSTALLED core under `cores/`. The playlists'
// `default_core_path` is empty, so the table was built from the `cores/*.info` files (`display_name`/`systemname`/
// `supported_extensions`), only for the ACTUALLY installed cores. Anything missing (e.g. PSP) has no core — PSP is handled by the
// PPSSPP launcher.
const SYSTEM_CORES = {
    'DOS': 'dosbox_pure_libretro.so',
    'MAME 2003-Plus': 'mame2003_plus_libretro.so',
    'Nintendo - Family Computer Disk System': 'mesen_libretro.so',
    'Nintendo - Nintendo 64': 'mupen64plus_next_libretro.so',
    'Nintendo - Nintendo Entertainment System': 'mesen_libretro.so',
    'Nintendo - Super Nintendo Entertainment System': 'mednafen_supafaust_libretro.so',
    'Sega - Game Gear': 'genesis_plus_gx_libretro.so',
    'Sega - Master System - Mark III': 'genesis_plus_gx_libretro.so',
    'Sega - Mega Drive - Genesis': 'genesis_plus_gx_libretro.so',
    'Sega - SG-1000': 'genesis_plus_gx_libretro.so',
    'Sony - PlayStation': 'mednafen_psx_hw_libretro.so',
};

function coreForSystem(system) {
    return SYSTEM_CORES[system] || null;
}

// The systems one core file serves in the table (Genesis Plus GX: four) — the reverse lookup of retroarch-history.js.
function systemsForCore(coreFile) {
    return Object.keys(SYSTEM_CORES).filter((system) => SYSTEM_CORES[system] === coreFile);
}

// FULL path of the core .so, or null if the table has no entry for it OR the file is not actually on disk (the table and the actually
// installed cores may drift apart after a future RetroArch update/core removal). Core location: the config root's `cores/` (flatpak
// AND the native online updater), for a native distro package the system libretro folder (⚠️ not verified on the machine).
const SYSTEM_CORE_DIRS = ['/usr/lib/x86_64-linux-gnu/libretro', '/usr/lib/libretro', '/usr/lib64/libretro'];

function corePathForSystem(retroarchRoot, system, systemDirs = SYSTEM_CORE_DIRS, infoDirs = retroarchInfoDirs()) {
    const core = coreForSystem(system);
    const coreDirs = [path.join(retroarchRoot, 'cores'), ...systemDirs];
    if (core) {
        for (const dir of coreDirs) {
            const fullPath = path.join(dir, core);
            if (fs.existsSync(fullPath)) return fullPath;
        }
    }
    return installedCoreForSystem(retroarchRoot, system, infoDirs, coreDirs);
}

// " (<core variant>)" off a core's display name: "Sony - PlayStation (Beetle PSX HW)" → "Sony - PlayStation". Not always the database
// name ("Nintendo - SNES / SFC (Beetle Supafaust)") — the last resort (retroarch-history.js names a ROM in no playlist by it).
function systemFromCoreName(coreName) {
    if (!coreName) return null;
    return String(coreName).replace(/\s*\([^)]*\)\s*$/, '').trim() || null;
}

// The core info files (`<core>.info`: `database = "System A|System B"`) — the flatpak ships them in its own `share/libretro/info` (both
// install roots), the online updater / a native install keeps them next to the cores or in `/usr/share/libretro/info`.
function retroarchInfoDirs(home = os.homedir()) {
    return [...flatpakAppFilesDirs(RETROARCH_FLATPAK_ID, home).map((files) => path.join(files, 'share', 'libretro', 'info')), '/usr/share/libretro/info'];
}

/** The systems of a core info file's `database` line. @param {string} infoText @returns {string[]} */
function coreInfoDatabases(infoText) {
    const m = /^database\s*=\s*"([^"]*)"/m.exec(String(infoText || ''));
    return m ? m[1].split('|').map((s) => s.trim()).filter(Boolean) : [];
}

/** Does a core info file name the system: its `database` line, or its `display_name` without the variant (the history's fallback). */
function infoNamesSystem(infoText, system) {
    if (coreInfoDatabases(infoText).includes(system)) return true;
    const m = /^display_name\s*=\s*"([^"]*)"/m.exec(String(infoText || ''));
    return !!m && systemFromCoreName(m[1]) === system;
}

// Fallback of the fixed table: the first INSTALLED core (`*_libretro.so` in a core folder — the config root's `cores/`, then a distro's
// system libretro folders; by name, the first folder wins per file) whose info file names the system — so a core downloaded with
// RetroArch's own online updater (Snes9x instead of the table's Beetle Supafaust) or packaged by the distro launches the games too.
function installedCoreForSystem(retroarchRoot, system, infoDirs = retroarchInfoDirs(), coreDirs = [path.join(retroarchRoot, 'cores'), ...SYSTEM_CORE_DIRS]) {
    const seen = new Set();
    for (const coresDir of coreDirs) {
        let cores;
        try { cores = fs.readdirSync(coresDir).filter((f) => f.endsWith('_libretro.so') && !seen.has(f)).sort(); } catch (err) { continue; }
        for (const core of cores) {
            seen.add(core);
            const infoName = core.replace(/\.so$/, '.info');
            for (const dir of [coresDir, path.join(retroarchRoot, 'info'), ...infoDirs]) {
                let text;
                try { text = fs.readFileSync(path.join(dir, infoName), 'utf8'); } catch (err) { continue; }
                if (infoNamesSystem(text, system)) return path.join(coresDir, core);
                break; // the first info file found is the core's
            }
        }
    }
    return null;
}

module.exports = { coreForSystem, systemsForCore, corePathForSystem, coreInfoDatabases, installedCoreForSystem, systemFromCoreName };
