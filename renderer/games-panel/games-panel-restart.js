// A game launch that main held because its launcher is already running and has to start fresh: Heroic + frame generation / MangoHud — the
// env only reaches a NEW Heroic process (lib/ipc/launch-ipc.js, the `launcher-restart-needed` push → renderer/ipc.js). The toast asks;
// launching the SAME game again within `LAUNCHER_RESTART_CONFIRM_MS` confirms it (the repo's arm-then-confirm pattern): main closes the
// launcher — a game running inside it closes too, the toast says so — then launches. Background:
// docs/dev/launching.md#heroic-with-frame-generation-or-mangohud

import { btnGlyph } from '../controller/controller-labels.js';
import { tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';

export const LAUNCHER_RESTART_CONFIRM_MS = 10000;

let pendingLauncherRestart = null; // null, or { launcherId, appName, until }

/** The held launch: remember it + the toast that asks. @param {{ launcherId?: string, appName?: string, name?: string }} data */
export function armLauncherRestart(data, now = Date.now()) {
    if (!data || !data.launcherId) return;
    pendingLauncherRestart = { launcherId: data.launcherId, appName: data.appName || '', until: now + LAUNCHER_RESTART_CONFIRM_MS };
    showStatus(tr('toast.launcherRestartNeeded', { name: String(data.name || data.launcherId).toUpperCase(), launch: btnGlyph('confirm') }), true,
        { ms: LAUNCHER_RESTART_CONFIRM_MS });
}

/** Whether this launch confirms the held one — then it is used up. @param {string} launcherId @param {string} appName */
export function takeLauncherRestart(launcherId, appName, now = Date.now()) {
    const p = pendingLauncherRestart;
    if (!p || p.launcherId !== launcherId || p.appName !== (appName || '') || now >= p.until) return false;
    pendingLauncherRestart = null;
    return true;
}
