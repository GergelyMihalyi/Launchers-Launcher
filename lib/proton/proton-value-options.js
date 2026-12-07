// @ts-check
'use strict';

// The choices of the Proton value rows (lib/proton/proton-switches.js `PROTON_VALUES`): the active monitors' connectors, and the FSR4
// versions of GE-Proton's own upscaler manifest — protonfixes caches it at every launch with an upscaler
// (`<cache>/protonfixes/upscalers/manifest.json`, on the host and inside the Heroic / Steam flatpak); we only read it, never download it.
// Background: docs/dev/proton.md#value-rows

const fs = require('fs');
const os = require('os');
const path = require('path');
const { flatpakCacheRoot } = require('../xdg.js');
const { listMonitors: listDisplayMonitors } = require('../output/displays.js');
const { HEROIC_FLATPAK_ID } = require('../launchers/heroic-library.js');
const { STEAM_FLATPAK_ID } = require('../launchers/steam-library.js');
const { validProtonValue } = require('./proton-switches.js');

/** @typedef {{ value: string, label: string }} ProtonValueOption */

/** Where protonfixes caches its manifest: the host (native Steam, a native Heroic), the Heroic and the Steam flatpak. */
function manifestPaths(homeDir = os.homedir()) {
    const rel = path.join('upscalers', 'manifest.json');
    return [
        path.join(homeDir, '.cache', 'protonfixes', rel),
        path.join(flatpakCacheRoot(HEROIC_FLATPAK_ID, 'protonfixes', homeDir), rel),
        path.join(flatpakCacheRoot(STEAM_FLATPAK_ID, 'protonfixes', homeDir), rel),
    ];
}

/** The FSR4 driver DLL versions of a parsed manifest (`fsr_40_drv`, not the dev builds). Pure. @param {any} manifest @returns {string[]} */
function fsr4VersionsOf(manifest) {
    const list = manifest && Array.isArray(manifest.fsr_40_drv) ? manifest.fsr_40_drv : [];
    return list.filter((d) => d && !d.is_dev_file && validProtonValue('fsr4Version', d.version)).map((d) => d.version);
}

/** Newest first (numeric per part: 4.10.0 > 4.9.1). Pure. @param {string} a @param {string} b */
function compareVersionsDesc(a, b) {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pb[i] || 0) - (pa[i] || 0);
        if (d) return d;
    }
    return 0;
}

/**
 * @param {{ homeDir?: string, readFile?: (p: string) => Promise<string>, stat?: (p: string) => Promise<{ mtimeMs: number, size: number }>,
 *   listMonitors?: () => Promise<any[]> }} [opts] for tests
 */
function createProtonValueOptions(opts = {}) {
    const readFile = opts.readFile || ((p) => fs.promises.readFile(p, 'utf8'));
    const stat = opts.stat || ((p) => fs.promises.stat(p));
    const listMonitors = opts.listMonitors || listDisplayMonitors;
    /** @type {Map<string, { sig: string, versions: string[] }>} a manifest is ~160 KB: parsed again only when it changes */
    const parsed = new Map();

    /** @param {string} file @returns {Promise<string[]>} */
    async function versionsIn(file) {
        try {
            const st = await stat(file);
            const sig = `${st.mtimeMs}:${st.size}`;
            const hit = parsed.get(file);
            if (hit && hit.sig === sig) return hit.versions;
            const versions = fsr4VersionsOf(JSON.parse(await readFile(file)));
            parsed.set(file, { sig, versions });
            return versions;
        } catch {
            return []; // no such cache (GE never ran FSR4 there) or a broken file
        }
    }

    /** @returns {Promise<string[]>} every cache's versions, newest first */
    async function fsr4Versions() {
        const lists = await Promise.all(manifestPaths(opts.homeDir).map(versionsIn));
        return [...new Set(lists.flat())].sort(compareVersionsDesc);
    }

    /** @returns {Promise<ProtonValueOption[]>} the active outputs (Wine's Wayland driver sees only those), label "DP-3 — 2560×1080" */
    async function monitors() {
        const list = await listMonitors().catch(() => null);
        return (Array.isArray(list) ? list : [])
            .filter((m) => m && m.active && validProtonValue('waylandMonitor', m.name))
            .map((m) => ({ value: m.name, label: typeof m.label === 'string' && m.label ? m.label : m.name }));
    }

    /** @returns {Promise<Record<string, ProtonValueOption[]>>} `{ <value id>: [{ value, label }] }` */
    async function options() {
        const [mons, versions] = await Promise.all([monitors(), fsr4Versions()]);
        return { waylandMonitor: mons, fsr4Version: versions.map((v) => ({ value: v, label: v })) };
    }

    return { options, fsr4Versions, monitors };
}

module.exports = { createProtonValueOptions, manifestPaths, fsr4VersionsOf, compareVersionsDesc };
