// @ts-check
'use strict';

// Background update of the ADDED launchers/emulators, so an update never pops up at game launch: the flatpak ones with
// `flatpak update` (per installation, only their app ids — passwordless for the active session via polkit `app-update`), the native
// ones that have an entry in `NATIVE_UPDATERS` (today: the RPCS3 AppImage). Runs at most every `APP_UPDATE_INTERVAL_MS`, only while
// no game / launcher session is active, and a session start aborts a run in progress (it is retried at the next tick). Steam is
// deliberately not touched (user decision, 2026-12-03). Background: docs/dev/install-update.md#background-launcher-updates

const { flatpakRunAppId, flatpakErrorLine } = require('../flatpak/flatpak-parse.js');
const { createRpcs3Updater } = require('./rpcs3-update.js');
const {
    FLATPAK_UPDATE_TIMEOUT_MS, APP_UPDATE_START_DELAY_MS, APP_UPDATE_TICK_MS, APP_UPDATE_INTERVAL_MS,
} = require('../timings.js');

/** Launcher id → native updater factory (`(deps) => { run(ctx) }`) — only for a NATIVE (non-flatpak) added launcher. */
const NATIVE_UPDATERS = {
    rpcs3: createRpcs3Updater,
};

// --- Pure ---

/**
 * The flatpak launchers to update, grouped by installation (`user` / `system` / a named one) — only the installed ones.
 * @param {any[]} launchers @param {{ appId: string, installation: string }[]} installed
 * @returns {Map<string, { appId: string, name: string, id: string }[]>} (`id` = the launcher's own id, for its download chip)
 */
function flatpakTargets(launchers, installed) {
    const groups = new Map();
    const seen = new Set();
    for (const l of launchers || []) {
        if (!l || l.cmd !== 'flatpak') continue;
        const appId = flatpakRunAppId(l.args);
        if (!appId) continue;
        for (const row of installed.filter((a) => a.appId === appId)) {
            const key = `${row.installation}\t${appId}`;
            if (seen.has(key)) continue;
            seen.add(key);
            if (!groups.has(row.installation)) groups.set(row.installation, []);
            groups.get(row.installation).push({ appId, name: l.name || appId, id: l.id });
        }
    }
    return groups;
}

/** The `flatpak update` option of an installation. @param {string} installation */
function installationArgs(installation) {
    if (installation === 'user') return ['--user'];
    if (installation === 'system') return ['--system'];
    return [`--installation=${installation}`];
}

/** Is a run due: never ran / the interval passed / the clock went back. */
function isDue(lastRunAt, now, interval = APP_UPDATE_INTERVAL_MS) {
    return !Number.isFinite(lastRunAt) || now - lastRunAt >= interval || now < lastRunAt;
}

/** The version of an app in an installation from a `listFlatpakAppVersions` result. */
function versionOf(list, installation, appId) {
    const row = (list || []).find((a) => a.appId === appId && a.installation === installation);
    return row ? row.version : '';
}

// --- The updater ---

/**
 * @param {Object} deps
 * @param {((msg: string) => void) & { warn: (msg: string) => void, error: (msg: string) => void }} deps.log
 * @param {() => any[]} deps.getLaunchers the added (active) launchers
 * @param {() => boolean} deps.isBusy a game / launcher session or a package install is running
 * @param {() => boolean} deps.isEnabled the `appAutoUpdate` pref
 * @param {() => any} deps.readState the `appUpdates` config key
 * @param {(state: any) => void} deps.writeState
 * @param {(status: any) => void} deps.onChange push to the renderer
 * @param {(launcher: any) => Promise<boolean>} deps.isLauncherRunning
 * @param {{ listVersions: () => Promise<{ appId: string, installation: string, version: string }[]|null>,
 *   run: (args: string[], onLine: any, timeoutMs: number, signal: AbortSignal) => Promise<{ code: number|null, out: string, aborted?: boolean }> }} deps.flatpak
 * @param {{ begin: (launcherId: string, kind: 'update') => { progress: (pct: number) => void, end: (ok?: boolean) => void } }} [deps.downloads]
 *   the top bar's download chips (lib/ipc/downloads-ipc.js): a flatpak update group's launchers while it runs (no %), a native
 *   updater's download with its %
 * @param {Record<string, (deps: any) => { run: (ctx: any) => Promise<any> }>} [deps.nativeUpdaters] for tests
 * @param {() => number} [deps.now] for tests
 */
function createAppUpdater(deps) {
    const { log, getLaunchers, isBusy, isEnabled, readState, writeState, onChange, isLauncherRunning, flatpak } = deps;
    const downloads = deps.downloads || { begin: () => ({ progress() {}, end() {} }) };
    const now = deps.now || Date.now;
    const natives = Object.fromEntries(Object.entries(deps.nativeUpdaters || NATIVE_UPDATERS).map(([id, make]) => [id, make({ log })]));
    let running = false;
    /** @type {AbortController|null} */
    let controller = null;
    let cancelledLast = false;

    function state() {
        const s = readState();
        return s && typeof s === 'object' ? s : {};
    }

    function status() {
        const s = state();
        return {
            enabled: isEnabled(), running, cancelled: cancelledLast,
            lastRunAt: Number.isFinite(s.lastRunAt) ? s.lastRunAt : null, items: Array.isArray(s.items) ? s.items : [],
        };
    }

    async function updateFlatpaks(launchers, signal, items) {
        const before = await flatpak.listVersions();
        if (!before) {
            if (launchers.some((l) => l && l.cmd === 'flatpak')) items.push({ id: 'flatpak', name: 'Flatpak', status: 'failed', reason: 'flatpak list' });
            return false;
        }
        const groups = flatpakTargets(launchers, before);
        const done = [];
        for (const [installation, apps] of groups) {
            if (signal.aborted) return true;
            const args = ['update', '-y', '--noninteractive', ...installationArgs(installation), ...apps.map((a) => a.appId)];
            log(`[app-update] flatpak ${args.slice(3).join(' ')}`);
            const jobs = apps.map((a) => downloads.begin(a.id, 'update'));
            const res = await flatpak.run(args, null, FLATPAK_UPDATE_TIMEOUT_MS, signal);
            for (const job of jobs) job.end(!!res.aborted || res.code === 0);
            if (res.aborted) return true;
            if (res.code !== 0) {
                const reason = flatpakErrorLine(res.out) || `exit ${res.code}`;
                log.warn(`[app-update] flatpak update (${installation}) failed: ${reason}`);
                for (const a of apps) items.push({ id: a.appId, name: a.name, status: 'failed', reason });
            } else {
                done.push(...apps.map((a) => ({ ...a, installation })));
            }
        }
        const after = done.length ? (await flatpak.listVersions()) || before : before;
        for (const a of done) {
            const from = versionOf(before, a.installation, a.appId);
            const to = versionOf(after, a.installation, a.appId);
            items.push(from !== to ? { id: a.appId, name: a.name, status: 'updated', from, to } : { id: a.appId, name: a.name, status: 'up-to-date', to });
            if (from !== to) log(`[app-update] ${a.appId}: ${from || '?'} → ${to || '?'}`);
        }
        return false;
    }

    /**
     * One run. `manual` (the Settings button): ignores the interval and the pref, still refuses during a game.
     * @param {{ manual?: boolean }} [opts]
     * @returns {Promise<boolean>} whether it ran
     */
    async function runOnce({ manual = false } = {}) {
        if (running || isBusy()) return false;
        if (!manual && (!isEnabled() || !isDue(state().lastRunAt, now()))) return false;
        running = true;
        cancelledLast = false;
        controller = new AbortController();
        const { signal } = controller;
        onChange({ ...status(), justFinished: false });
        const items = [];
        let cancelled = false;
        try {
            const launchers = getLaunchers() || [];
            cancelled = await updateFlatpaks(launchers, signal, items);
            for (const l of launchers) {
                if (cancelled || signal.aborted) { cancelled = true; break; }
                const updater = l && l.cmd !== 'flatpak' ? natives[l.id] : null;
                if (!updater) continue;
                let job = null; // only once the download itself starts
                const onProgress = (/** @type {number} */ pct) => (job = job || downloads.begin(l.id, 'update')).progress(pct);
                const r = await updater.run({ launcher: l, signal, isRunning: () => isLauncherRunning(l).catch(() => false), onProgress });
                if (job) job.end(r.status !== 'failed');
                if (r.status === 'cancelled') { cancelled = true; break; }
                items.push({ id: l.id, name: l.name || l.id, ...r });
            }
        } catch (err) {
            log.error(`[app-update] error: ${err && err.message ? err.message : err}`);
        } finally {
            running = false;
            controller = null;
        }
        if (cancelled) {
            cancelledLast = true;
            log('[app-update] aborted (a game / launcher started) — retried later');
        } else {
            writeState({ lastRunAt: now(), items });
        }
        onChange({ ...status(), justFinished: !cancelled, manual });
        return true;
    }

    /** A session starts: abort a run in progress (bandwidth / CPU belong to the game). */
    function cancel() {
        if (controller) controller.abort();
    }

    const tick = () => { runOnce().catch((err) => log.error(`[app-update] tick: ${err.message}`)); };
    let started = false;
    /** The first check after `APP_UPDATE_START_DELAY_MS`, then every `APP_UPDATE_TICK_MS` (it only runs when due). */
    function start() {
        if (started) return;
        started = true;
        setTimeout(tick, APP_UPDATE_START_DELAY_MS).unref();
        setInterval(tick, APP_UPDATE_TICK_MS).unref();
    }

    return { runOnce, cancel, start, status };
}

module.exports = { createAppUpdater, flatpakTargets, installationArgs, isDue, NATIVE_UPDATERS };
