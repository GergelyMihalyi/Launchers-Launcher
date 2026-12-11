// @ts-check
'use strict';

// The startup monitor's switch (Settings → TV mode → startup display): one switch at a time (the latest request queued), the layout read
// back and re-applied once, and the "Keep this display?" countdown — if the chosen monitor was not active BEFORE the switch, the picture
// may go dark with no way back by controller, so the switch stays pending for `MONITOR_CONFIRM_MS` (✕ = `confirmStartupMonitor`, ○ =
// `revertStartupMonitor`) and without confirmation the previous layout + `display.monitor` are restored. The timer runs on the MAIN
// side (the renderer may be dark). Once a switch is final, the startup audio device follows it (`startupSinkFollow`,
// ./startup-sink-follow.js). The IPC around it: lib/ipc/output-ipc.js. Background: docs/dev/output-tv.md#monitor-backends,
// docs/dev/renderer/settings.md#notable-sub-views

const { MONITOR_CONFIRM_MS, MONITOR_REVERT_RETRY_MS } = require('../timings.js');

/**
 * Names of the active monitors in priority order (an unknown priority sorts last). Pure.
 * @param {Array<{ name: string, active?: boolean, priority?: number }>} monitors
 * @returns {string[]}
 */
function activeNames(monitors) {
    return monitors.filter((m) => m.active).sort((a, b) => (a.priority || 99) - (b.priority || 99)).map((m) => m.name);
}

/**
 * @param {Object} deps
 * @param {{ listMonitors: () => Promise<any[]>, readDisplayConfig: () => any, writeDisplayConfig: (patch: any) => any,
 *   applyStartupMonitor: (name: string, log: any, opts: { keepOthers: boolean, monitors: any[] }) => Promise<any>,
 *   restoreActiveMonitors: (names: string[], log: any) => Promise<boolean> }} deps.displays lib/output/displays.js
 * @param {{ maybePowerOnTv: (log: any) => Promise<any> }} deps.startupOutputs lib/output/startup-outputs.js
 * @param {(msg: string) => void} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {number} [deps.confirmMs] length of the "Keep?" window (overridable for tests)
 * @param {number} [deps.revertRetryMs] wait before the 2nd restore attempt (the output of a TV just woken over CEC may appear within
 *   this; overridable for tests)
 * @param {((output: string) => Promise<boolean>)|null} [deps.moveWindowToOutput] moves the launcher window (lib/window/window-to-output.js)
 *   — needed with `keepOtherMonitors`, because the old output stays on and KWin does not move the window by itself
 * @param {{ follow: (output: string) => Promise<void>, cancel: () => void }|null} [deps.startupSinkFollow] ./startup-sink-follow.js
 */
function createMonitorSwitch({
    displays, startupOutputs, log, sendToRenderer, confirmMs = MONITOR_CONFIRM_MS, revertRetryMs = MONITOR_REVERT_RETRY_MS,
    moveWindowToOutput = null, startupSinkFollow = null,
}) {
    /** @type {{ timer: any, prevActive: string[], prevMonitor: string|null, name: string } | null} */
    let pendingMonitor = null;

    // Only ONE monitor switch runs at a time: `kscreen-doctor` + the TV's mode change take seconds, and meanwhile the
    // user presses ✕ again — in production 7 parallel switches ran within 1.5 s, and after the racing kscreen calls
    // several monitors stayed active. Of the requests arriving while one runs, only the LATEST is kept and runs after
    // the current one. The restore (`revertStartupMonitor`) waits for the running one too.
    let switchRun = null; // Promise of the switch in progress
    let queuedMonitor = null;

    function setStartupMonitor(name) {
        if (switchRun) {
            queuedMonitor = name;
            log(`Startup monitor: switch in progress — ${name} queued`);
            return switchRun;
        }
        switchRun = (async () => {
            try {
                let next = name;
                while (next) {
                    queuedMonitor = null;
                    await switchMonitor(next);
                    next = queuedMonitor;
                }
            } finally {
                switchRun = null;
            }
        })();
        return switchRun;
    }

    async function switchMonitor(name) {
        try {
            const before = await displays.listMonitors();
            const cfgBefore = displays.readDisplayConfig();
            const keepOthers = cfgBefore.keepOtherMonitors === true;
            const chosen = before.find((m) => m.name === name);
            const label = chosen ? chosen.label : name;
            const activeBefore = activeNames(before);
            // Already exactly this situation (saved + the only/active monitor) → no kscreen call, no CEC spam,
            // no "Keep?" — just acknowledge.
            const alreadyThere = cfgBefore.monitor === name && activeBefore.includes(name)
                && (keepOthers || activeBefore.length === 1);
            if (alreadyThere && !pendingMonitor) {
                sendToRenderer('monitor-config-changed', { success: true, name, label });
                followSink(name); // picking it again also mends a startup sink left on another monitor
                return;
            }
            // The provably visible state BEFORE the switch — during an already pending switch the very first
            // (pre-unconfirmed-switch) state stays the restore target.
            const prev = pendingMonitor
                ? { prevActive: pendingMonitor.prevActive, prevMonitor: pendingMonitor.prevMonitor }
                : { prevActive: activeBefore, prevMonitor: cfgBefore.monitor };
            clearPending();
            if (startupSinkFollow) startupSinkFollow.cancel(); // a follow of the previous choice must not switch the sound meanwhile
            const wasActive = activeBefore.includes(name);

            displays.writeDisplayConfig({ monitor: name });
            // If the monitor just chosen is the TV (the CEC adapter's connector), turn it on too — guarded by
            // itself (it reads the config just written), fire-and-forget (cec-ctl may take seconds, do not wait for
            // it). BEFORE the output switch, as at startup: sent right after the TV's output came on, it was lost
            // in production (a DP→HDMI adapter training its link to the standby TV) — docs/dev/output-tv.md#cec
            startupOutputs.maybePowerOnTv(log);
            await displays.applyStartupMonitor(name, log, { keepOthers, monitors: before });
            await verifyLayout(name, keepOthers);
            // The other outputs stayed on → the window does not move by itself ("the TV turned on, but the
            // launcher stayed on the original monitor").
            if (keepOthers && moveWindowToOutput) await moveWindowToOutput(name);
            const needsConfirm = !wasActive && prev.prevActive.length > 0;
            if (needsConfirm) {
                const timer = setTimeout(() => { revertStartupMonitor('timeout'); }, confirmMs);
                if (timer && typeof timer.unref === 'function') timer.unref();
                pendingMonitor = { timer, name, ...prev };
            }
            sendToRenderer('monitor-config-changed', {
                success: true, name, label,
                ...(needsConfirm ? { confirmMs } : {}),
            });
            if (!needsConfirm) followSink(name);
        } catch (err) {
            log(`Startup monitor switch error: ${err.message}`);
            sendToRenderer('monitor-config-changed', { success: false, name });
        }
    }

    // After kscreen-doctor returns KWin may still adjust — check that the chosen monitor really is active (and
    // without `keepOthers` ONLY that one); if not, apply it once more. The result is logged (traceable on the
    // machine if it still drifts).
    async function verifyLayout(name, keepOthers) {
        const ok = (mons) => {
            const act = activeNames(mons);
            return act.includes(name) && (keepOthers || act.length === 1);
        };
        let after = await displays.listMonitors();
        if (ok(after)) return;
        log(`Startup monitor: active after the switch: ${activeNames(after).join(', ') || '—'} (expected: ${name}) — retrying`);
        await displays.applyStartupMonitor(name, log, { keepOthers, monitors: after });
        after = await displays.listMonitors();
        if (!ok(after)) log(`Startup monitor: still active after the retry: ${activeNames(after).join(', ') || '—'}`);
    }

    // In the background: the sink of a woken TV appears seconds later (./startup-sink-follow.js never throws).
    function followSink(name) {
        if (startupSinkFollow) startupSinkFollow.follow(name).catch(() => {});
    }

    function clearPending() {
        if (pendingMonitor) clearTimeout(pendingMonitor.timer);
        pendingMonitor = null;
    }

    // ✕ on the "Keep?" bar — the switch is final.
    function confirmStartupMonitor() {
        if (!pendingMonitor) return;
        const { name } = pendingMonitor;
        log(`Startup monitor confirmed: ${name}`);
        clearPending();
        followSink(name);
    }

    // The countdown expired (`reason: 'timeout'`) OR ○ (`'user'`) — back to the previous layout + the previous
    // `display.monitor` (`null` → the key is deleted).
    async function revertStartupMonitor(reason = 'user') {
        if (switchRun) await switchRun.catch(() => {}); // after a switch currently running
        if (!pendingMonitor) return;
        const { prevActive, prevMonitor, name } = pendingMonitor;
        clearPending();
        log(`Startup monitor restored (${reason}): ${name} -> ${prevActive.join(', ')}`);
        try {
            displays.writeDisplayConfig({ monitor: prevMonitor });
            // If the previous startup monitor is the TV, WAKE it over CEC too — it may have been turned off during
            // the "Keep?" window (in production the TV stayed dark after switching back). `maybePowerOnTv` decides
            // from the config just written back (only acts for the CEC adapter's connector), in parallel with the
            // kscreen step.
            const powerOn = startupOutputs.maybePowerOnTv(log);
            let restored = await displays.restoreActiveMonitors(prevActive, log);
            if (!restored) {
                // The TV that was off may have removed its output too — one more attempt after the wake-up.
                await powerOn;
                await new Promise((r) => setTimeout(r, revertRetryMs));
                restored = await displays.restoreActiveMonitors(prevActive, log);
            }
            if (!restored) {
                // Nothing to restore to: the currently VISIBLE monitor stays, and so does the config — otherwise the
                // next start would switch to a dark display.
                displays.writeDisplayConfig({ monitor: name });
                log(`Startup monitor: the previous output (${prevActive.join(', ')}) is unavailable — ${name} stays`);
                sendToRenderer('monitor-config-reverted', { name, reason, kept: true });
                return;
            }
            sendToRenderer('monitor-config-reverted', { name: prevMonitor, reason });
        } catch (err) {
            log(`Startup monitor restore error: ${err.message}`);
            sendToRenderer('monitor-config-reverted', { name: prevMonitor, reason, error: true });
        }
    }

    // Quitting during a pending switch (PS combo, TV-mode exit): no time left for the kscreen step, but the
    // CONFIG must not stay on the unconfirmed monitor — otherwise the next start's `applyStartupOutputs()`
    // would switch to the (possibly dark) display again. Synchronous.
    function abandonPendingMonitor() {
        if (!pendingMonitor) return;
        const { prevMonitor, name } = pendingMonitor;
        clearPending();
        try {
            displays.writeDisplayConfig({ monitor: prevMonitor });
            log(`Startup monitor unconfirmed (${name}) — config restored on exit`);
        } catch (err) {
            log(`Startup monitor config restore error: ${err.message}`);
        }
    }

    return { setStartupMonitor, confirmStartupMonitor, revertStartupMonitor, abandonPendingMonitor };
}

module.exports = { createMonitorSwitch, activeNames };
