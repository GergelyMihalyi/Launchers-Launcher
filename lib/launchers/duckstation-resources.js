// @ts-check
'use strict';

// DuckStation's own resources folder of the found install: `gamedb.yaml` (the official titles + metadata — the scan, the details) and
// `discsets.yaml` (the multi-disc sets, ./duckstation-discsets.js), each read once per found location and cached (the files change only
// with a DuckStation update). A factory of the flatpak app ID (the constant of ./duckstation-library.js — the library builds the one
// instance). Details: docs/dev/launchers/duckstation.md

const fs = require('fs');
const path = require('path');
const os = require('os');
const { flatpakAppFilesDirs } = require('../xdg.js');
const { parseDiscSets, discSetSerials } = require('./duckstation-discsets.js');

/** @param {string} flatpakId DuckStation's flatpak app ID (duckstation-library.js `DUCKSTATION_FLATPAK_ID`) */
function createDuckstationResources(flatpakId) {
    // The resources folders of the flatpak install — both the user- AND system-level install roots (like PCSX2's `pcsx2ResourcesDirs()`),
    // each in two layouts: `files/bin/resources` (the older build) and `files/squashfs-root/usr/bin/resources` (the build that unpacks the
    // official AppImage — seen on the machine 2026-12-05).
    function dirs(homeDir = os.homedir()) {
        return [
            ...flatpakAppFilesDirs(flatpakId, homeDir)
                .flatMap((files) => [path.join(files, 'bin', 'resources'), path.join(files, 'squashfs-root', 'usr', 'bin', 'resources')]),
            // Native install (AUR / manual) — ⚠️ not verified on the machine
            '/opt/duckstation/resources', '/usr/share/duckstation/resources', '/usr/lib/duckstation/resources',
        ];
    }

    /** @param {string} [homeDir] @returns {string|null} the first folder holding a `gamedb.yaml` */
    function findDir(homeDir) {
        for (const dir of dirs(homeDir)) {
            try {
                if (fs.statSync(path.join(dir, 'gamedb.yaml')).isFile()) return dir;
            } catch (err) { /* try the next install root */ }
        }
        return null;
    }

    // The `gamedb.yaml` path of the found install, or null (the details / the Games panel filter read its `metadata:` blocks —
    // lib/games/metadata/ps-gamedb-metadata.js).
    function gameDbFile(homeDir = os.homedir()) {
        const dir = findDir(homeDir);
        return dir ? path.join(dir, 'gamedb.yaml') : null;
    }

    /** @type {{ dir: string|null, text: string } | null} */
    let cachedGameDb = null;
    /** @param {string} [homeDir] */
    function gameDbText(homeDir) {
        const dir = findDir(homeDir);
        if (cachedGameDb && cachedGameDb.dir === dir) return cachedGameDb.text;
        let text = '';
        try {
            text = dir ? fs.readFileSync(path.join(dir, 'gamedb.yaml'), 'utf8') : '';
        } catch (err) { /* unreadable → file-name titles */ }
        cachedGameDb = { dir, text };
        return text;
    }

    // Missing `discsets.yaml` → no known sets (the "(Disc N)" file names still merge).
    /** @type {{ dir: string|null, sets: Map<string, import('./duckstation-discsets.js').DiscSet> } | null} */
    let cachedDiscSets = null;
    function discSets(homeDir = os.homedir()) {
        const dir = findDir(homeDir);
        if (cachedDiscSets && cachedDiscSets.dir === dir) return cachedDiscSets.sets;
        let text = '';
        try {
            text = dir ? fs.readFileSync(path.join(dir, 'discsets.yaml'), 'utf8') : '';
        } catch (err) { /* an older DuckStation without the file */ }
        cachedDiscSets = { dir, sets: parseDiscSets(text) };
        return cachedDiscSets.sets;
    }

    // Every serial of a disc's set (itself alone outside a set) — the details view sums DuckStation's playtime of a multi-disc row over them.
    /** @param {string} serial @param {string} [homeDir] */
    function discSerials(serial, homeDir = os.homedir()) {
        return discSetSerials(discSets(homeDir), serial);
    }

    return { dirs, findDir, gameDbFile, gameDbText, discSets, discSerials };
}

module.exports = { createDuckstationResources };
