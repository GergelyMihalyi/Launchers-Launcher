// Main → renderer pushes of a launch's course: the game took the screen / the launcher came forward, the running game, its end (the
// session summary toast) and a failed or held launch — each releases the loading screen and re-syncs the home edge state.

import { syncEdge } from '../controller/controller-edge.js';
import { btnGlyph } from '../controller/controller-labels.js';
import { currentPad } from '../controller/controller-read.js';
import { formatDuration } from '../format.js';
import { setCircleHoldStart } from '../gamepad.js';
import { refreshProtonGames } from '../games-panel/games-panel-proton.js';
import { armLauncherRestart } from '../games-panel/games-panel-restart.js';
import { refreshSteamEnvGames } from '../games-panel/games-panel-steam-env.js';
import { tr } from '../i18n/i18n.js';
import { endLaunching } from '../launching.js';
import { hideLoading, playtimeReminderText, sessionSummary, showLoadingReturning } from '../overlays.js';
import { playtimeReminderHours } from '../settings/settings-simple-prefs.js';
import { HOME_EDGE_KEYS, buttonStates, homeView, isLaunching, launchSessionName, setActiveSessionInfo, setLaunchErrorAt } from '../state.js';
import { showStatus } from '../toast.js';
import { ignoreError } from '../util.js';

// Subscribes the launch pushes (called once by renderer/ipc.js).
export function wireLaunchPushes() {
    // The launcher brought forward from outside (launcher icon / `launchers-launcher-show.sh` while a game runs): the launch loader must not stay
    // — the Games strip's "back to it" tile takes you back into the game.
    window.launcher.onLauncherRevealed(() => {
        if (!isLaunching) return;
        endLaunching();
        hideLoading();
        homeView.onSessionChanged();
    });

    // The game took the screen (the launcher waits behind it — that frame shows the moment the game's window goes) or exited / failed (main
    // brings the launcher back after a short delay, then `app-closed`): the loading screen must not say "STARTING" or offer a cancel any more.
    window.launcher.onLauncherReturning(() => {
        if (!isLaunching) return;
        showLoadingReturning();
    });

    // The running game: main's `active-session` push (spawn → { appId, name, cover }, close → null).
    window.launcher.onActiveSession((info) => {
        setActiveSessionInfo(info && info.name ? info : null);
        homeView.onSessionChanged();
    });

    window.launcher.onAppClosed((summary) => {
        endLaunching();
        // The launcher window may have been hidden for hours, the `pollGamepad` rAF loop was paused → `buttonStates` is stale. If a button is held
        // at the MOMENT of the return (e.g. the exiting game's own confirmation), it would look like a fresh press (`ps` → `quit()`, `cross` → card
        // launch). So it is synced to the physical state (the `syncEdge` gotcha pattern, see docs/dev/renderer/input.md).
        const gp = currentPad();
        if (gp) syncEdge(buttonStates, gp, HOME_EDGE_KEYS);
        setCircleHoldStart(null);
        hideLoading();
        homeView.render(); // refresh the recently played content + "● RUNNING" badges from the fresh `launchers`
        homeView.refreshContinue();
        // Steam writes the launch options at a game's start: a line pasted meanwhile shows now (the Steam games' cover badges)
        refreshSteamEnvGames().then(() => refreshProtonGames()).catch(ignoreError);
        // a session this renderer did not start (taken over after a crash, a reloaded page) names itself in the summary
        showStatus(sessionSummaryText(summary, launchSessionName || (summary && summary.name) || ''));
        const reminder = playtimeReminderText(summary, playtimeReminderHours);
        if (reminder) showStatus(reminder, false, { ms: 6000 });
    });

    window.launcher.onAppError(({ appId, error, errorKey, params }) => {
        abortLaunchUi();
        // main sends a key (errorKey + params) + HU prose (error) as a fallback. The toast says that Select now opens the Log directly
        // (renderer/gamepad.js).
        const msg = errorKey ? tr(errorKey, params || {}) : error;
        setLaunchErrorAt(performance.now());
        showStatus(tr('toast.errorLog', { msg, view: btnGlyph('view') }), true);
    });

    // The launcher of the game already runs and has to start fresh (Heroic + frame generation / MangoHud) — the same launch again confirms
    // (renderer/games-panel/games-panel-restart.js).
    window.launcher.onLauncherRestartNeeded((data) => {
        abortLaunchUi();
        armLauncherRestart(data);
    });
}

// The session summary on return — the decision is in `sessionSummary()` of renderer/overlays.js (tested), only the text here.
function sessionSummaryText(summary, name) {
    const s = sessionSummary(summary, name);
    if (!s) return tr('toast.backToLauncher');
    return tr(s.key, { name: s.name, session: formatDuration(s.sessionMs), total: formatDuration(s.totalMs) });
}

// A failed / held launch: the loading screen goes, the home screen takes input again.
function abortLaunchUi() {
    endLaunching();
    // The same "launcher return" gotcha as in `onAppClosed` (see the detailed explanation there): the spawn-watchdog/`child.on('error')` branch
    // also goes through `scheduleBringToFront()`, so the window may already have been hidden (the `pollGamepad` rAF loop paused) by the time
    // this event arrives — sync `buttonStates` to the current physical button state before doing anything else with it.
    const gp = currentPad();
    if (gp) syncEdge(buttonStates, gp, HOME_EDGE_KEYS);
    setCircleHoldStart(null);
    hideLoading();
}
