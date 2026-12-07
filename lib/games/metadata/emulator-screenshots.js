// @ts-check
'use strict';

// WHERE each emulator saves its OWN screenshots and how a file names its game: one `<x>ShotDirs(...)` per emulator → the folders +
// file-name tests that local-screenshots.js lists (the descriptor's `screenshots(params, name)`, lib/launchers/emulator-sources/;
// RetroArch from game-metadata.js). Read from the emulators' sources 2026-12-04 (the machine's folders were still empty):
//   RetroArch   `retroarch.cfg` `screenshot_directory` (empty / `default` or `screenshots_in_content_dir` → next to the ROM;
//               `sort_screenshots_by_content_enable` → a subfolder named after the ROM's folder); `<ROM name>-YYMMDD-HHMMSS.png`
//               (`auto_screenshot_filename` off: `<ROM name>.png`); a ROM in an archive is named after the member (some cores: the archive)
//   PCSX2       `inis/PCSX2.ini` `[Folders] Snapshots` (default `snaps`): `<title>_<SERIAL>_<YYYYMMDDHHMMSS>.<png|jpg|webp>`, "organize by
//               game" in a `<title>/` subfolder — matched by the serial (the title may be the localized one)
//   DuckStation `settings.ini` `[Folders] Screenshots` (default `screenshots`): `<title> YYYY-MM-DD-HH-MM-SS.<ext>` or the "in game
//               folder" formats' `<title>/` subfolder; `<title>` = its game list title (= the gamedb name the library shows)
//   PPSSPP      `PSP/SCREENSHOT/<DISC_ID>_NNNNN.<jpg|png>` (homebrew without a disc id: none)
//   Dolphin     data `ScreenShots/<GAMEID>/<GAMEID>_YYYY-MM-DD_HH-MM-SS.png` (fallback / old style: `ScreenShots/<GAMEID>…` itself)
//   RPCS3       `screenshots/<TITLE_ID>/<TITLE_ID>_screenshot_<date>.png`
//   Ryujinx     `screenshots/<title>_YYYY-MM-DD_HH-MM-SS.png` (Ryubing; `<title>` = its own `games/<id>/gui/metadata.json` title)
//   NONE:       Cemu (one shared folder, `Screenshot_<date>.png` — no game in the name), melonDS (no screenshot feature).
// The emulators' file-name sanitizing on Linux: `/` (+ PCSX2 / DuckStation: control characters and `*`) → `_`. Never throws.

const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { escapeRegExp } = require('../../parse.js');
const { iniValue, cfgValue } = require('../../emu-config/ini-text.js');
const { resolveConfigDir } = require('../../emu-config/config-dir.js');
const { splitArchivePath } = require('../../launchers/shared/libretro-archive-path.js');

/** @typedef {import('./local-screenshots.js').ShotDir} ShotDir */

/** @param {string} p */
async function readText(p) {
    try {
        return await fsp.readFile(p, 'utf8');
    } catch {
        return null;
    }
}

/** @param {unknown} v */
const text = (v) => (typeof v === 'string' ? v.trim() : '');

// The file-name sanitizing on Linux: the stenzek-family (PCSX2 / DuckStation) `Path::SanitizeFileName`, Ryujinx's `SanitizeFileName`.
/** @param {string} s */
const sanitizeName = (s) => s.replace(/[\u0000-\u001f/*]/g, '_');
/** @param {string} s */
const sanitizeRyujinxName = (s) => s.replace(/[\u0000/]/g, '_');

/** @param {string} pattern @returns {(name: string) => boolean} */
function nameTest(pattern) {
    const re = new RegExp(pattern, 'i');
    return (name) => re.test(name);
}

/**
 * RetroArch: the screenshot folder of a ROM (`path` of the playlist entry, `archive.zip#member.ext` for a packed one) + its names.
 * @param {string} configRoot @param {unknown} romPath @param {string} [homeDir]
 * @returns {Promise<ShotDir[]>}
 */
async function retroarchShotDirs(configRoot, romPath, homeDir = os.homedir()) {
    const rom = text(romPath);
    if (!configRoot || !rom) return [];
    const cfg = await readText(path.join(configRoot, 'retroarch.cfg'));
    const { file, member } = splitArchivePath(rom);
    // A packed ROM's screenshots carry the member's name (a core that takes the archive itself: the archive's).
    const bases = [...new Set((member ? [member, file] : [file]).map((p) => path.parse(path.basename(p)).name).filter(Boolean))];
    if (!bases.length) return [];
    const contentDir = path.dirname(file);
    let dir = resolveConfigDir(cfgValue(cfg, 'screenshot_directory'), configRoot, '', homeDir);
    if (dir && cfgValue(cfg, 'sort_screenshots_by_content_enable') === 'true') dir = path.join(dir, path.basename(contentDir));
    if (!dir || cfgValue(cfg, 'screenshots_in_content_dir') === 'true') dir = contentDir;
    const dated = cfgValue(cfg, 'auto_screenshot_filename') !== 'false';
    const names = bases.map(escapeRegExp).join('|');
    return [{ dir, match: nameTest(`^(?:${names})${dated ? '-\\d{6}-\\d{6}' : ''}\\.(?:png|bmp)$`) }];
}

/**
 * PCSX2 — by the serial in the name (`_SLUS-20946_20261204153012.png`), in the snapshots folder and its per-game subfolders.
 * @param {string} configRoot @param {unknown} serial @param {string} [homeDir] @returns {Promise<ShotDir[]>}
 */
async function pcsx2ShotDirs(configRoot, serial, homeDir = os.homedir()) {
    const id = text(serial);
    if (!configRoot || !id) return [];
    const ini = await readText(path.join(configRoot, 'inis', 'PCSX2.ini'));
    const dir = resolveConfigDir(iniValue(ini, 'Folders', 'Snapshots'), configRoot, path.join(configRoot, 'snaps'), homeDir);
    return [{ dir, subdirs: true, match: nameTest(`_${escapeRegExp(sanitizeName(id))}_\\d{14}(?:_\\(\\d+\\))?\\.(?:png|jpe?g|webp)$`) }];
}

/**
 * DuckStation — by the game's title (`<title> 2026-12-04-15-30-12.png` / `<title> … (2).png`, or the `<title>/` subfolder); a multi-disc row's
 * title has no disc tag, the running disc's does (`<title> (Disc 2) …`).
 * @param {string} configRoot @param {unknown} title @param {string} [homeDir] @returns {Promise<ShotDir[]>}
 */
async function duckstationShotDirs(configRoot, title, homeDir = os.homedir()) {
    const name = sanitizeName(text(title));
    if (!configRoot || !name) return [];
    const ini = await readText(path.join(configRoot, 'settings.ini'));
    const dir = resolveConfigDir(iniValue(ini, 'Folders', 'Screenshots'), configRoot, path.join(configRoot, 'screenshots'), homeDir);
    const stamp = '\\d{4}-\\d{2}-\\d{2}-\\d{2}-\\d{2}-\\d{2}(?: \\(\\d+\\))?\\.(?:png|jpe?g|webp)$';
    const esc = escapeRegExp(name);
    const disc = '(?: \\(Dis[ck] \\d{1,2}\\))?';
    return [
        { dir, match: nameTest(`^${esc}${disc} ${stamp}`) },
        { dir: path.join(dir, name), match: nameTest(`^(?:${esc}${disc} )?${stamp}`) },
    ];
}

/** PPSSPP — `PSP/SCREENSHOT/<DISC_ID>_00000.jpg`. @param {string} configRoot @param {unknown} discId @returns {ShotDir[]} */
function ppssppShotDirs(configRoot, discId) {
    const id = text(discId);
    if (!configRoot || !id) return [];
    return [{ dir: path.join(configRoot, 'PSP', 'SCREENSHOT'), match: nameTest(`^${escapeRegExp(id)}_\\d{5}\\.(?:jpe?g|png)$`) }];
}

/** Dolphin — the game's own `ScreenShots/<GAMEID>/` (+ the old flat style). @param {string} dataRoot @param {unknown} gameId @returns {ShotDir[]} */
function dolphinShotDirs(dataRoot, gameId) {
    const id = text(gameId);
    if (!dataRoot || !id || /[/\\]|^\.\.?$/.test(id)) return [];
    const root = path.join(dataRoot, 'ScreenShots');
    return [{ dir: path.join(root, id) }, { dir: root, match: nameTest(`^${escapeRegExp(id)}[-_]`) }];
}

/** RPCS3 — `screenshots/<TITLE_ID>/`. @param {string} configRoot @param {unknown} titleId @returns {ShotDir[]} */
function rpcs3ShotDirs(configRoot, titleId) {
    const id = text(titleId);
    if (!configRoot || !/^[A-Za-z0-9_-]+$/.test(id)) return [];
    return [{ dir: path.join(configRoot, 'screenshots', id) }];
}

/**
 * Ryujinx — by the title Ryujinx itself knows the game by (its `games/<titleid>/gui/metadata.json`), else the shown name.
 * @param {string} configRoot @param {unknown} titleId @param {unknown} [shownName] @returns {Promise<ShotDir[]>}
 */
async function ryujinxShotDirs(configRoot, titleId, shownName) {
    if (!configRoot) return [];
    const id = text(titleId).toLowerCase();
    let own = '';
    if (/^[0-9a-f]{16}$/.test(id)) {
        try {
            own = text(JSON.parse(await readText(path.join(configRoot, 'games', id, 'gui', 'metadata.json')) || '{}').title);
        } catch { /* not opened in Ryujinx yet */ }
    }
    const titles = [...new Set([own, text(shownName)].filter(Boolean).map(sanitizeRyujinxName))];
    if (!titles.length) return [];
    const names = titles.map(escapeRegExp).join('|');
    return [{
        dir: path.join(configRoot, 'screenshots'),
        match: nameTest(`^(?:${names})_\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}\\.png$`),
    }];
}

module.exports = {
    retroarchShotDirs, pcsx2ShotDirs, duckstationShotDirs, ppssppShotDirs, dolphinShotDirs, rpcs3ShotDirs, ryujinxShotDirs,
};
