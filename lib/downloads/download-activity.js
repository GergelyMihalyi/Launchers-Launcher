// @ts-check
'use strict';

// The downloads in progress, one group per launcher → the top bar's download chips (renderer/home/download-status.js): explicit jobs
// (`begin` — a launcher install, a background update) and the network downloads lib/net.js reports (`observe`, attributed to a
// launcher by their target folder, download-owner.js). A group shows only after `DOWNLOAD_SHOW_DELAY_MS` of running, a pause shorter
// than `DOWNLOAD_SETTLE_MS` keeps it, and it ends as done / failed for a moment; the changes go out throttled. Never throws.
// Background: docs/dev/infrastructure.md#download-activity

const {
    DOWNLOAD_SHOW_DELAY_MS, DOWNLOAD_SETTLE_MS, DOWNLOAD_PUSH_THROTTLE_MS, DOWNLOAD_DONE_SHOW_MS, DOWNLOAD_FAILED_SHOW_MS,
} = require('../timings.js');

/** @typedef {'install'|'update'|'details'|'covers'} DownloadKind */
/**
 * @typedef {{ id: string, kind: DownloadKind, name: string, icon: string, accent: string, pct: number|null,
 *   state: 'active'|'done'|'failed' }} DownloadItem
 */
/** @typedef {{ progress: (pct: number|null) => void, end: (ok?: boolean) => void }} DownloadJob */
/** @typedef {{ kind: DownloadKind, explicit: boolean, pct: number|null, ended: boolean }} JobState */

// The kind a group shows while several run at once, and the order of the chips: the user's own action first.
/** @type {DownloadKind[]} */
const KIND_ORDER = ['install', 'update', 'details', 'covers'];

/** @param {unknown} p */
const clampPct = (p) => (typeof p === 'number' && Number.isFinite(p) ? Math.max(0, Math.min(100, Math.floor(p))) : null);

/**
 * A launcher's name + icon + accent (the icon's plate, as on its card): the added launcher's, else its catalog entry's, else the bare
 * id with no icon.
 * @param {string} id @param {any[]} launchers @param {any[]} catalog
 * @returns {{ name: string, icon: string, accent: string }}
 */
function launcherLabel(id, launchers, catalog) {
    const find = (/** @type {any[]} */ list) => (Array.isArray(list) ? list.find((l) => l && l.id === id) : null);
    const own = find(launchers);
    const entry = find(catalog);
    return {
        name: (own && own.name) || (entry && entry.name) || id,
        icon: (own && own.icon) || (entry && entry.icon) || '',
        accent: (own && own.accent) || (entry && entry.accent) || '',
    };
}

/**
 * @param {object} deps
 * @param {(items: DownloadItem[]) => void} deps.onChange the throttled push
 * @param {(launcherId: string) => { name: string, icon: string, accent?: string }} deps.labelOf
 * @param {(dest: string) => import('./download-owner.js').DownloadOwner|null} deps.ownerOf
 * @param {(msg: string) => void} [deps.log]
 */
function createDownloadActivity({ onChange, labelOf, ownerOf, log = () => {} }) {
    /** @type {Map<string, any>} */
    const groups = new Map();
    /** @type {any} */
    let pushTimer = null;
    let order = 0;

    /** @param {() => void} fn @param {number} ms */
    const later = (fn, ms) => {
        const t = setTimeout(fn, ms);
        if (typeof t.unref === 'function') t.unref();
        return t;
    };

    // The bar of a group: a single job's own % (an install, one large file) — kept through the settle pause; a series of downloads has
    // no meaningful total → `null` (a sliding bar).
    const groupPct = (/** @type {any} */ g) => (g.state === 'done' ? 100 : g.jobsEver === 1 ? g.lastJob.pct : null);
    const topKind = (/** @type {any} */ g) => KIND_ORDER.find((k) => [...g.running].some((j) => j.kind === k)) || g.kind;

    /** @returns {DownloadItem[]} */
    function snapshot() {
        return [...groups.values()].filter((g) => g.visible)
            .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.order - b.order)
            .map((g) => ({ id: g.id, kind: g.kind, name: g.name, icon: g.icon, accent: g.accent, pct: groupPct(g), state: g.state }));
    }

    function changed() {
        if (pushTimer) return;
        pushTimer = later(() => {
            pushTimer = null;
            try {
                onChange(snapshot());
            } catch (err) {
                log(`[downloads] push error: ${err && err.message}`);
            }
        }, DOWNLOAD_PUSH_THROTTLE_MS);
    }

    const show = (/** @type {any} */ g) => {
        g.visible = true;
        g.due = false;
        changed();
    };

    // The last job ended (after the settle pause for a network series): a group never shown just goes, a shown one stays done / failed
    // for a moment.
    function finishGroup(/** @type {any} */ g) {
        clearTimeout(g.showTimer);
        g.showTimer = null;
        if (!g.visible) {
            groups.delete(g.id);
            return;
        }
        g.state = g.failed ? 'failed' : 'done';
        changed();
        g.endTimer = later(() => {
            if (groups.get(g.id) === g) groups.delete(g.id);
            changed();
        }, g.failed ? DOWNLOAD_FAILED_SHOW_MS : DOWNLOAD_DONE_SHOW_MS);
    }

    function newGroup(/** @type {string} */ id, /** @type {DownloadKind} */ kind) {
        let label;
        try {
            label = labelOf(id);
        } catch {
            label = { name: id, icon: '' };
        }
        const g = {
            id, kind, name: label.name || id, icon: label.icon || '', accent: label.accent || '', running: new Set(), jobsEver: 0, lastJob: null,
            visible: false, due: false, failed: false, state: 'active', order: order++, showTimer: null, settleTimer: null, endTimer: null,
        };
        // Shown once it has run this long; if that moment falls into a settle pause, at the next job.
        g.showTimer = later(() => {
            g.showTimer = null;
            if (g.running.size) show(g);
            else g.due = true;
        }, DOWNLOAD_SHOW_DELAY_MS);
        groups.set(id, g);
        return g;
    }

    /**
     * @param {string} id @param {DownloadKind} kind @param {boolean} explicit @param {number|null} pct
     * @returns {DownloadJob}
     */
    function start(id, kind, explicit, pct) {
        let g = groups.get(id);
        if (!g) {
            g = newGroup(id, kind);
        } else if (g.state !== 'active') { // finished but still on screen: back to work
            clearTimeout(g.endTimer);
            g.endTimer = null;
            g.state = 'active';
            g.failed = false;
            g.jobsEver = 0;
        }
        clearTimeout(g.settleTimer);
        g.settleTimer = null;
        /** @type {JobState} */
        const job = { kind, explicit, pct: clampPct(pct), ended: false };
        g.running.add(job);
        g.jobsEver += 1;
        g.lastJob = job;
        g.kind = topKind(g);
        if (g.due) show(g);
        else if (g.visible) changed();
        const group = g;
        return {
            progress(p) {
                const v = clampPct(p);
                if (job.ended || v === job.pct) return;
                job.pct = v;
                if (group.visible) changed();
            },
            end(ok = true) {
                if (job.ended) return;
                job.ended = true;
                group.running.delete(job);
                if (explicit && !ok) group.failed = true;
                if (group.running.size) {
                    group.kind = topKind(group);
                    if (group.visible) changed();
                } else if (explicit) {
                    finishGroup(group);
                } else {
                    group.settleTimer = later(() => {
                        group.settleTimer = null;
                        finishGroup(group);
                    }, DOWNLOAD_SETTLE_MS);
                }
            },
        };
    }

    const NOOP_JOB = { progress() {}, end() {} };

    /**
     * An explicit job of a launcher (an install with its %, an update without one).
     * @param {string} launcherId @param {DownloadKind} kind @param {{ pct?: number|null }} [opts]
     * @returns {DownloadJob}
     */
    function begin(launcherId, kind, { pct = null } = {}) {
        if (typeof launcherId !== 'string' || !launcherId || !KIND_ORDER.includes(kind)) return NOOP_JOB;
        return start(launcherId, kind, true, pct);
    }

    /**
     * lib/net.js's observer: a download to `dest` that belongs to a launcher (download-owner.js) joins its group; others → `null`.
     * @param {string} url @param {string} dest
     * @returns {{ progress: (received: number, total: number) => void, end: (ok: boolean) => void } | null}
     */
    function observe(url, dest) {
        let owner = null;
        try {
            owner = ownerOf(dest);
        } catch {
            owner = null;
        }
        if (!owner) return null;
        const job = start(owner.launcherId, owner.kind, false, null);
        return {
            progress: (received, total) => { if (total > 0) job.progress((received / total) * 100); },
            end: (ok) => job.end(ok),
        };
    }

    return { begin, observe, snapshot };
}

module.exports = { createDownloadActivity, launcherLabel, KIND_ORDER };
