// A game launch that main held because its launcher is already running and has to start fresh: Heroic + frame generation / MangoHud — the
// env only reaches a NEW Heroic process (lib/ipc/launch-ipc.js, the `launcher-restart-needed` push → renderer/ipc/launch-pushes.js). The toast asks;
// launching the SAME game again within `LAUNCHER_RESTART_CONFIRM_MS` confirms it (the repo's arm-then-confirm pattern): main closes the
// launcher — a game running inside it closes too, the toast says so — then launches. A launch from the Games panel closed the panel, so a
// held one reopens it: its location memory puts the focus back on the held game, and the confirming ✕ hits that game, not the home
// screen's focused one. Background: docs/dev/launching.md#heroic-with-frame-generation-or-mangohud

import { btnGlyph } from '../controller/controller-labels.js';
import { tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';
import { openGamesPanel } from './games-panel.js';

export const LAUNCHER_RESTART_CONFIRM_MS = 10000;

let pendingLauncherRestart = null; // null, or { launcherId, appName, until }
let launchLeftPanel = false; // the latest game launch closed the open Games panel (startGameLaunch)

/** Where the latest game launch started — every one sets it (games-panel-launch.js). @param {boolean} v */
export function setLaunchLeftPanel(v) { launchLeftPanel = v; }

/** The held launch: remember it + the toast that asks. @param {{ launcherId?: string, appName?: string, name?: string }} data */
export function armLauncherRestart(data, now = performance.now()) {
    if (!data || !data.launcherId) return;
    pendingLauncherRestart = { launcherId: data.launcherId, appName: data.appName || '', until: now + LAUNCHER_RESTART_CONFIRM_MS };
    if (launchLeftPanel) {
        launchLeftPanel = false;
        openGamesPanel();
    }
    showStatus(tr('toast.launcherRestartNeeded', { name: String(data.name || data.launcherId).toUpperCase(), launch: btnGlyph('confirm') }), true,
        { ms: LAUNCHER_RESTART_CONFIRM_MS });
}

/** Whether this launch confirms the held one — then it is used up. @param {string} launcherId @param {string} appName */
export function takeLauncherRestart(launcherId, appName, now = performance.now()) {
    const p = pendingLauncherRestart;
    if (!p || p.launcherId !== launcherId || p.appName !== (appName || '') || now >= p.until) return false;
    pendingLauncherRestart = null;
    return true;
}
