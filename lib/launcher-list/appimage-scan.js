// @ts-check
'use strict';

// Finds a catalog program installed as an AppImage in the usual AppImage folders (`~/Applications` — AppImageLauncher, EmuDeck;
// `~/AppImages` — Gear Lever; `~/.local/bin`), by its file name, so it needs no manual path. The found file is one more native
// candidate of the entry (`nativeCmdsOf`, launcher-variants.js). Part of the `lib/launcher-list/` facade.
// Background: docs/dev/launchers/README.md#native-vs-flatpak-variant

const fs = require('fs');
const os = require('os');
const path = require('path');

const APPIMAGE_DIR_NAMES = ['Applications', 'AppImages', '.local/bin'];

// What may follow the program's name in an AppImage file name (`Cemu-2.6-x86_64`, `pcsx2-v2.2.0-linux-appimage-x64-Qt`,
// `rpcs3-v0.0.34-17196-c1e4a6ac_linux64`): version parts and build numbers, a commit hash, platform / build tags. Any other word
// means another program (`Steam-ROM-Manager-2.5.29` is NOT Steam).
const TAG_PATTERNS = [
    /^v?\d[a-z0-9]*$/,
    /^[0-9a-f]{7,40}$/,
    /^(?:linux|anylinux|appimage|x86|x64|amd|amd64|aarch|aarch64|arm64|i386|i686|qt|sdl|gtk|wayland|portable|release|stable|nightly|canary|latest|continuous|dev|beta|alpha|rc)\d*$/,
];

/** @param {string} s */
const tokensOf = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** @param {string} [home] */
function appImageDirs(home = os.homedir()) {
    return APPIMAGE_DIR_NAMES.map((d) => path.join(home, d));
}

// The name keys of a catalog entry: its id, its name and its native command names, as word lists.
/** @param {any} entry @returns {string[][]} */
function entryKeys(entry) {
    const n = entry && entry.nativeCmd;
    const names = [entry && entry.id, entry && entry.name, ...(Array.isArray(n) ? n : [n])];
    const keys = names.filter((x) => typeof x === 'string' && x).map(tokensOf).filter((k) => k.length);
    return keys.filter((k, i) => keys.findIndex((o) => o.join(' ') === k.join(' ')) === i);
}

// Is `fileName` an AppImage of the entry: `<key words>[<tags>].AppImage`. Pure.
/** @param {any} entry @param {string} fileName */
function isAppImageNameOf(entry, fileName) {
    if (typeof fileName !== 'string' || !/\.appimage$/i.test(fileName)) return false;
    const words = tokensOf(fileName.slice(0, -'.appimage'.length));
    return entryKeys(entry).some((key) => key.length <= words.length
        && key.every((w, i) => words[i] === w)
        && words.slice(key.length).every((w) => TAG_PATTERNS.some((re) => re.test(w))));
}

// An absolute path to an AppImage of the entry (wherever it is) — recognizes the native variant of an added launcher even after
// the file is gone, so the startup repair can switch it to the flatpak one. Pure.
/** @param {any} entry @param {any} cmd */
function isAppImageOf(entry, cmd) {
    return typeof cmd === 'string' && path.isAbsolute(cmd) && isAppImageNameOf(entry, path.basename(cmd));
}

// The entry's AppImage among the scanned files (several versions: the highest version number first). Pure.
/** @param {any} entry @param {string[]} files absolute paths @returns {string|null} */
function matchAppImage(entry, files) {
    const hits = (files || []).filter((f) => isAppImageNameOf(entry, path.basename(f)));
    hits.sort((a, b) => path.basename(b).localeCompare(path.basename(a), undefined, { numeric: true }));
    return hits[0] || null;
}

// The executable `*.AppImage` files directly in the folders (a symlink is followed). A downloaded one without `u+x` is skipped:
// the manual path makes it executable once the user picks it. Never throws.
/** @param {string[]} dirs @returns {string[]} */
function scanAppImageFiles(dirs) {
    const out = [];
    for (const dir of dirs) {
        let names = [];
        try { names = fs.readdirSync(dir); } catch (err) { continue; }
        for (const name of names) {
            if (name.startsWith('.') || !/\.appimage$/i.test(name)) continue;
            const full = path.join(dir, name);
            try {
                const st = fs.statSync(full);
                if (st.isFile() && (st.mode & 0o111)) out.push(full);
            } catch (err) { /* broken symlink / vanished */ }
        }
    }
    return out;
}

// Scanned once, then from memory (`nativeCmdsOf` is synchronous and frequent); `rescanAppImages()` before an install detection
// round picks up a newly placed file. The key is the folder list (a test changes HOME).
/** @type {null | { key: string, files: string[] }} */
let cache = null;

function scannedAppImages() {
    const dirs = appImageDirs();
    const key = dirs.join('\n');
    if (!cache || cache.key !== key) cache = { key, files: scanAppImageFiles(dirs) };
    return cache.files;
}

function rescanAppImages() {
    cache = null;
}

/** @param {any} entry @returns {string|null} */
function findAppImage(entry) {
    return matchAppImage(entry, scannedAppImages());
}

module.exports = {
    appImageDirs, isAppImageNameOf, isAppImageOf, matchAppImage, scanAppImageFiles, findAppImage, rescanAppImages,
};
