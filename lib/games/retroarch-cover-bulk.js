// @ts-check
'use strict';

// The RetroArch launcher menu's "Download missing covers": per system the missing boxarts (plan), what the libretro-thumbnails listing
// has of them + the download size (estimate), and the background job downloading them — one system at a time, a few files in parallel,
// cancellable, its state pushed to the renderer. Only names the repo's listing holds are requested (no blind tries: thousands of 404s).
// The pictures go into RetroArch's own `thumbnails/<System>/Named_Boxarts/<label>.png` (like the lazy download).
// Background: docs/dev/launchers/retroarch.md#download-every-missing-cover

const fsp = require('fs').promises;
const path = require('path');
const { requireDeps } = require('../ipc/require-deps.js');
const { libretroThumbLabel, fetchLibretroThumbnail } = require('../launchers/shared/libretro-thumbs.js');
const { pickThumbName } = require('../launchers/shared/libretro-thumb-match.js');

const PARALLEL = 4;
const PUSH_EVERY_MS = 400;
// A symlink of the listing has no size of its own (it points at another picture) — counted with the listing's average.
const FALLBACK_BYTES = 400 * 1024;

/**
 * The playlist items whose boxart is not on disk — once per label (the copies of the same ROM share the picture). Pure.
 * @param {{ label: string, path: string }[]} games
 * @param {Set<string>} present the file names in the system's `Named_Boxarts/`
 */
function missingItems(games, present) {
    const seen = new Set();
    const out = [];
    for (const g of Array.isArray(games) ? games : []) {
        if (!g || typeof g.label !== 'string' || !g.label || seen.has(g.label)) continue;
        seen.add(g.label);
        if (!present.has(`${libretroThumbLabel(g.label)}.png`)) out.push({ label: g.label, romPath: g.path });
    }
    return out;
}

/**
 * What the listing has of the missing items: `[{ label, romPath, name }]` + the summed size. Pure.
 * @param {{ label: string, romPath?: string }[]} items
 * @param {{ lookup: any, sizes: Map<string, number> }} idx
 */
function availableItems(items, idx) {
    const known = [...idx.sizes.values()].filter((n) => n > 0);
    const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : FALLBACK_BYTES;
    const out = [];
    let bytes = 0;
    for (const it of items) {
        const name = pickThumbName(idx.lookup, it);
        if (!name) continue;
        out.push({ ...it, name });
        bytes += idx.sizes.get(name) || avg;
    }
    return { items: out, bytes: Math.round(bytes) };
}

/**
 * @param {Object} deps
 * @param {() => string} deps.retroarchConfigRoot
 * @param {() => Promise<any>} deps.loadAll the full RetroArch set, `[{ system, games: [{ label, path }] }]` (the `retroAll` worker scan)
 * @param {{ lookup: (system: string) => Promise<any> }} deps.thumbIndex lib/launchers/shared/libretro-thumb-index.js
 * @param {(url: string, dest: string) => Promise<any>} deps.download the shared (miss-cached) cover download
 * @param {(root: string, system: string, label: string) => string} deps.thumbnailPath retroarch-library.js `retroarchThumbnailPath`
 * @param {(system: string) => boolean} deps.isSystemDirName
 * @param {() => boolean} deps.downloadOn the `coverDownload` switch
 * @param {(state: any) => void} deps.onState the job state, pushed to the renderer
 * @param {() => void} deps.onSystemDone after a system's run (the lists' caches → their covers show)
 * @param {(msg: string) => void} deps.log
 * @param {() => number} [deps.now]
 */
function createRetroarchCoverBulk(deps) {
    requireDeps(deps, [
        'retroarchConfigRoot', 'loadAll', 'thumbIndex', 'download', 'thumbnailPath', 'isSystemDirName', 'downloadOn', 'onState',
        'onSystemDone', 'log',
    ], 'createRetroarchCoverBulk');
    const { retroarchConfigRoot, loadAll, thumbIndex, download, thumbnailPath, isSystemDirName, downloadOn, onState, onSystemDone, log } = deps;
    const now = deps.now || (() => performance.now());

    /** @type {string[]} */
    let queue = [];
    /** @type {{ system: string, done: number, total: number, got: number } | null} */
    let current = null;
    let cancelled = false;
    /** @type {Promise<void> | null} */
    let draining = null;
    // the last finished run (`seq` grows — the renderer toasts each once)
    /** @type {{ seq: number, system: string, got: number, total: number, outcome: string } | null} */
    let finished = null;
    let lastPush = -Infinity;

    function state() {
        return { current: current && { ...current }, queue: [...queue], finished: finished && { ...finished } };
    }

    function push(force) {
        if (!force && now() - lastPush < PUSH_EVERY_MS) return;
        lastPush = now();
        onState(state());
    }

    async function presentNames(system) {
        try {
            return new Set(await fsp.readdir(path.dirname(thumbnailPath(retroarchConfigRoot(), system, 'x'))));
        } catch (err) {
            return new Set();
        }
    }

    async function systemGroups() {
        const groups = await loadAll();
        return (Array.isArray(groups) ? groups : []).filter((g) => g && isSystemDirName(g.system));
    }

    async function missingFor(system) {
        const grp = (await systemGroups()).find((g) => g.system === system);
        return grp ? missingItems(grp.games, await presentNames(system)) : [];
    }

    /** Per system: the distinct games + those without a boxart on disk (local only, no network). */
    async function plan() {
        const out = [];
        for (const grp of await systemGroups()) {
            const labels = new Set(grp.games.map((g) => g && g.label).filter(Boolean));
            if (!labels.size) continue;
            out.push({ system: grp.system, games: labels.size, missing: missingItems(grp.games, await presentNames(grp.system)).length });
        }
        return out;
    }

    /**
     * How many of a system's missing covers the listing has, and their size (the listing is fetched once — the network).
     * @param {string} system
     */
    async function estimate(system) {
        const items = await missingFor(system);
        const idx = items.length ? await thumbIndex.lookup(system) : null;
        if (items.length && !idx) return { system, known: false, missing: items.length, available: 0, bytes: 0 };
        const avail = idx ? availableItems(items, idx) : { items: [], bytes: 0 };
        return { system, known: true, missing: items.length, available: avail.items.length, bytes: avail.bytes };
    }

    async function runSystem(system) {
        const root = retroarchConfigRoot();
        const items = await missingFor(system);
        const idx = items.length ? await thumbIndex.lookup(system) : null;
        if (items.length && !idx) return { got: 0, total: items.length, outcome: 'noListing' };
        const work = idx ? availableItems(items, idx).items : [];
        if (!current) return { got: 0, total: 0, outcome: 'cancelled' };
        current.total = work.length;
        push(true);
        let next = 0;
        const worker = async () => {
            while (!cancelled && next < work.length) {
                const it = work[next++];
                const ok = await fetchLibretroThumbnail({
                    download, system, label: it.label, names: [it.name], mirrorOnly: true, dest: thumbnailPath(root, system, it.label),
                }).catch(() => false);
                if (!current) return;
                current.done += 1;
                if (ok) current.got += 1;
                push(false);
            }
        };
        await Promise.all(Array.from({ length: Math.min(PARALLEL, work.length) }, worker));
        return { got: current.got, total: work.length, outcome: cancelled ? 'cancelled' : 'done' };
    }

    async function drain() {
        while (queue.length && !cancelled) {
            const system = queue.shift();
            current = { system, done: 0, total: 0, got: 0 }; // `total` stays 0 while the listing is fetched
            push(true);
            let res;
            try {
                res = await runSystem(system);
            } catch (err) {
                log(`[covers] RetroArch ${system}: ${err.message}`);
                res = { got: current ? current.got : 0, total: current ? current.total : 0, outcome: 'failed' };
            }
            log(`[covers] RetroArch ${system}: ${res.got} of ${res.total} downloaded (${res.outcome})`);
            finished = { seq: (finished ? finished.seq : 0) + 1, system, ...res };
            current = null;
            if (res.got) onSystemDone();
            push(true);
        }
    }

    // One drain at a time; a system queued while a cancelled one winds down starts a fresh drain afterwards.
    function kick() {
        if (draining) return;
        cancelled = false;
        draining = drain()
            .catch((err) => log(`[covers] RetroArch bulk download: ${err.message}`))
            .finally(() => {
                draining = null;
                current = null;
                if (queue.length) kick();
                else push(true);
            });
    }

    /**
     * Queues a system (or, with null, every system with missing covers); one runs at a time. False when the switch is off.
     * @param {string | null} system
     */
    async function start(system) {
        if (!downloadOn()) return false;
        const systems = system ? [system] : (await plan()).filter((p) => p.missing).map((p) => p.system);
        for (const s of systems) if (isSystemDirName(s) && s !== (current && current.system) && !queue.includes(s)) queue.push(s);
        if (draining) push(true);
        else kick();
        return true;
    }

    /** Stops the running system after its files in flight and drops the queue. */
    function cancel() {
        if (!current && !queue.length) return;
        cancelled = true;
        queue = [];
        push(true);
    }

    return { plan, estimate, start, cancel, state };
}

module.exports = { createRetroarchCoverBulk, missingItems, availableItems };
