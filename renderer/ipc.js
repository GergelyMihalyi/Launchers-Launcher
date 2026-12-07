// Main -> renderer notifications (window.launcher.on*). The home screen is reached ONLY via `homeView` (renderer/state.js). Toast texts go
// through `tr('toast.*')`.

import { applyScreenReaderPref } from './a11y.js';
import { syncEdge } from './controller/controller-edge.js';
import { btnGlyph, setMainControllerType } from './controller/controller-labels.js';
import { currentPad } from './controller/controller-read.js';
import { renderControllerStatus, setCtrlBtItems } from './controller/controller-status.js';
import { normalizeFeedback } from './feedback.js';
import { endLaunching, setCircleHoldStart } from './gamepad.js';
import { applyGameCollections, loadGameCollections } from './games-panel/games-panel-collections.js';
import { refreshGameFacetsInBackground } from './games-panel/games-panel-facets.js';
import { refreshGamesPanelFavoritesIfOpen } from './games-panel/games-panel-favorites.js';
import { applyHiddenGamesFromMain } from './games-panel/games-panel-filter.js';
import { refreshProtonGames } from './games-panel/games-panel-proton.js';
import { armLauncherRestart } from './games-panel/games-panel-restart.js';
import { refreshSteamEnvGames } from './games-panel/games-panel-steam-env.js';
import { gamesPanel } from './games-panel/games-panel.js';
import { onRetroCoversState } from './home/card-menu-covers.js';
import { onRetroOneVariantPref, setSuppressLaunchersToast, suppressLaunchersToast } from './home/card-menu.js';
import { applyWarmupState } from './home/warmup.js';
import { setActiveLanguage, tr } from './i18n/i18n.js';
import { liInstallDone, liInstallProgress } from './launcher-install.js';
import { hideLoading, playtimeReminderText, sessionSummary, showLoadingReturning, showVolumeOverlay } from './overlays.js';
import { applyContrastPref, applyMotionPref, applyRepeatPref, renderAccessibilityView } from './settings/settings-accessibility.js';
import { onAppAutoUpdatePref, onAppUpdatesChanged } from './settings/settings-app-updates.js';
import { clearBtPairPrompt, onBtPairRequest } from './settings/settings-bt-pair.js';
import { btState, renderBtDeviceList, sortBtList } from './settings/settings-bt.js';
import { onEmuSetupChanged } from './settings/settings-emu-setup.js';
import { renderFeedbackViews } from './settings/settings-feedback.js';
import { applyLanguageEverywhere } from './settings/settings-language.js';
import { refreshLaunchersRows } from './settings/settings-launchers.js';
import { mainControllerView, setMainControllerCurrentMac } from './settings/settings-main-controller.js';
import { renderOutputBehaviorView, setObConfig } from './settings/settings-output-behavior.js';
import { onProtonDefaultsPush } from './settings/settings-proton.js';
import { onSaveBackupDone, onSaveRestoreDone } from './settings/settings-save-backup.js';
import { playtimeReminderHours } from './settings/settings-simple-prefs.js';
import { renderSleepTimerView, setSleepTimerEndsAt, setSleepTimerMinutes, sleepTimerMinutes } from './settings/settings-sleep-timer.js';
import { endMonitorConfirm, endMonitorSwitching, renderStartupOutput, startMonitorConfirm, startupConfig } from './settings/settings-startup.js';
import { PREF_VIEWS } from './settings/settings-toggle.js';
import { applyTvModeChanged } from './settings/settings-tv-mode.js';
import { applyUiScale, renderUiScaleView } from './settings/settings-ui-scale.js';
import { renderUpdateProgress, renderUpdateView, setUpdateInProgress, setUpdateStatus, updateInProgress } from './settings/settings-update.js';
import { refreshSettingsItemsIfShown, settingsView, viewFor } from './settings/settings.js';
import { wizInstallDone, wizInstallProgress } from './setup-wizard/wizard-done.js';
import { HOME_EDGE_KEYS, buttonStates, homeView, isLaunching, launchSessionName, setActiveSessionInfo, setCustomSections, setFeedbackState, setLaunchErrorAt, setLaunchers } from './state.js';
import { showStatus } from './toast.js';
import { formatDuration, ignoreError } from './util.js';

window.launcher.onVolumeChanged(({ volume }) => showVolumeOverlay(volume));

// The launcher brought forward from outside (launcher icon / `launchers-launcher-show.sh` while a game runs): the launch loader must not stay
// — the Games strip's "back to it" tile takes you back into the game.
window.launcher.onLauncherRevealed(() => {
    if (!isLaunching) return;
    endLaunching();
    hideLoading();
    homeView.onSessionChanged();
});

// The game exited / the launch failed — main brings the launcher back after a short delay (then `app-closed`): until then the loading screen
// must not say "STARTING" or offer a cancel.
window.launcher.onLauncherReturning(() => {
    if (!isLaunching) return;
    showLoadingReturning();
});

// The running game: main's `active-session` push (spawn → { appId, name, cover }, close → null).
window.launcher.onActiveSession((info) => {
    setActiveSessionInfo(info && info.name ? info : null);
    homeView.onSessionChanged();
});

// `git pull --ff-only` failed (the relaunch did not happen) — release the "update in progress" screen and show a toast. See
// renderer/settings/settings-update.js.
window.launcher.onUpdateFailed(({ message }) => {
    setUpdateInProgress(false);
    if (settingsView === 'update') {
        setUpdateStatus({ state: 'error', message });
        renderUpdateView();
    }
    showStatus(tr('toast.updateFailed'), true);
});

// The background launcher update started / finished (renderer/settings/settings-app-updates.js).
window.launcher.onAppUpdatesChanged((s) => onAppUpdatesChanged(s));

// The game save backup finished / failed (renderer/settings/settings-save-backup.js).
window.launcher.onSaveBackupDone((res) => onSaveBackupDone(res));
window.launcher.onSaveRestoreDone((res) => onSaveRestoreDone(res));
window.launcher.onSettingsImportFailed(() => showStatus(tr('toast.settingsImportFailed'), true));

// Restoring a config backup failed (the relaunch did not happen) — see renderer/settings/settings-config-backups.js.
window.launcher.onConfigRestoreFailed(() => {
    showStatus(tr('toast.configRestoreFailed'), true);
});

// A system command (power off/reboot/sleep) did not run — typically polkit refused it (on another machine where the user has no active
// local session). See settings-system.js.
window.launcher.onSystemActionFailed(() => {
    showStatus(tr('toast.systemActionFailed'), true);
});

// Self-update phase change — after the git pull, IF package.json/package-lock.json are affected too, main runs npm install automatically;
// this push signals that the "UPDATE IN PROGRESS…" screen text should change. See settings-update.js.
window.launcher.onApplyUpdateProgress(({ phase }) => {
    if (settingsView === 'update' && updateInProgress) renderUpdateProgress(phase);
});

// Sleep timer — session-only, main stores it. Initial query (e.g. the state of a timer armed before the panel opened) + the feedback of
// `set-sleep-timer`.
window.launcher.getSleepTimer().then(({ minutes, endsAt }) => {
    setSleepTimerMinutes(minutes || 0);
    setSleepTimerEndsAt(endsAt || null);
}).catch(ignoreError);
window.launcher.onSleepTimerChanged(({ minutes, endsAt }) => {
    setSleepTimerMinutes(minutes || 0);
    setSleepTimerEndsAt(endsAt || null);
    if (settingsView === 'sleep-timer') renderSleepTimerView();
    showStatus(sleepTimerMinutes > 0 ? tr('toast.sleepTimerOn', { minutes: sleepTimerMinutes }) : tr('toast.sleepTimerOff'));
});
window.launcher.onSleepTimerWarning(() => {
    showStatus(tr('toast.sleepTimerWarning'), true);
});

// In-app flatpak install — for the launcher-install.js overlay.
window.launcher.onFlatpakInstallProgress((data) => { liInstallProgress(data); wizInstallProgress(data); });
window.launcher.onFlatpakInstallDone((data) => { liInstallDone(data); wizInstallDone(data); });

// The user-made sidebar sections (`customSections`): initial load + push (create / rename / delete).
function applyCustomSections(list) {
    setCustomSections(Array.isArray(list) ? list : []);
    homeView.render();
}
window.launcher.getCustomSections().then(applyCustomSections).catch(ignoreError);
window.launcher.onCustomSectionsChanged(applyCustomSections);
// The user's game collections: initial load + push (games-panel-collections.js `applyGameCollections` redraws what shows them).
loadGameCollections().catch(ignoreError);
window.launcher.onGameCollectionsChanged(applyGameCollections);
// The background metadata refresh finished (Steam store / GameTDB / nlib data): an open Games panel's filter refetches its data.
window.launcher.onGameFacetsChanged(() => { if (gamesPanel.isOpen()) refreshGameFacetsInBackground(); });

window.launcher.onLaunchersChanged((next) => {
    setLaunchers(next);
    homeView.render();
    if (settingsView === 'launchers') refreshLaunchersRows();
    if (suppressLaunchersToast) {
        // The card quick menu / an undoable removal already showed its own toast (in Settings → Launchers too — the generic one would
        // hide the "△ UNDO" toast).
        setSuppressLaunchersToast(false);
    } else {
        showStatus(tr(settingsView === 'launchers' ? 'toast.launchersUpdated' : 'toast.orderSaved'));
    }
});

// Refreshes the "● RUNNING" badges + the recently played content (main-side poller / bringToFront / thumbnail-fetch push) - no toast
// (unlike the order save of launchers-changed); the home screen decides how targeted the redraw is (homeView.refreshRunning).
window.launcher.onRunningChanged((next) => {
    setLaunchers(next);
    homeView.refreshRunning();
    refreshGamesPanelFavoritesIfOpen(); // the same push for the favorite RetroArch covers
});

// The Games panel warmup indicator (see renderer/home/warmup.js): push + query at startup.
window.launcher.onGamesWarmupState(applyWarmupState);
// The RetroArch bulk cover download (launcher menu → "Download missing covers", renderer/home/card-menu-covers.js).
window.launcher.onRetroarchCoversState((state) => onRetroCoversState(state));
window.launcher.getGamesWarmupState().then(applyWarmupState).catch(ignoreError);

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
    showStatus(sessionSummaryText(summary, launchSessionName));
    const reminder = playtimeReminderText(summary, playtimeReminderHours);
    if (reminder) showStatus(reminder, false, { ms: 6000 });
});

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

window.launcher.onAppError(({ appId, error, errorKey, params }) => {
    abortLaunchUi();
    // main sends a key (errorKey + params) + HU prose (error) as a fallback. The toast says that Select now opens the Log directly
    // (renderer/gamepad.js).
    const msg = errorKey ? tr(errorKey, params || {}) : error;
    setLaunchErrorAt(Date.now());
    showStatus(tr('toast.errorLog', { msg, view: btnGlyph('view') }), true);
});

// The launcher of the game already runs and has to start fresh (Heroic + frame generation / MangoHud) — the same launch again confirms
// (renderer/games-panel/games-panel-restart.js).
window.launcher.onLauncherRestartNeeded((data) => {
    abortLaunchUi();
    armLauncherRestart(data);
});

window.launcher.onAudioSinkChanged(({ success, description, name }) => {
    if (success) {
        showStatus(tr('toast.audio', { name: description || name }));
    } else {
        showStatus(tr('toast.audioFailed'), true);
    }
});

window.launcher.onMonitorConfigChanged(({ success, label, name, confirmMs }) => {
    endMonitorSwitching(); // clears the "SWITCHING…" marker, selectable again (renderer/settings/settings-startup.js)
    if (success) {
        if (settingsView === 'startup-output') startupConfig.monitor = name;
        // The chosen monitor was not active → "Keep?" countdown; the toast only comes on confirmation.
        if (confirmMs) startMonitorConfirm(label || name, confirmMs);
        else showStatus(tr('toast.startupMonitor', { name: label || name }));
        if (settingsView === 'startup-output') renderStartupOutput();
    } else {
        showStatus(tr('toast.startupMonitorFailed'), true);
        if (settingsView === 'startup-output') renderStartupOutput();
    }
});

// The "Keep?" countdown expired / was declined with ○ — main has already reverted.
window.launcher.onMonitorConfigReverted(({ name, error, kept }) => {
    endMonitorConfirm();
    endMonitorSwitching();
    if (settingsView === 'startup-output') {
        startupConfig.monitor = name || null;
        renderStartupOutput();
    }
    // `kept`: the previous output (e.g. the TV turned off meanwhile) was not available — the visible one stays.
    if (kept) showStatus(tr('toast.monitorRevertKept', { name: name || '' }), true);
    else showStatus(tr(error ? 'toast.monitorRevertFailed' : 'toast.monitorReverted'), !!error);
});

window.launcher.onBtDeviceChanged(({ kind, success, action, mac, name, devices, canceled }) => {
    const st = btState[kind];
    st.busyMac = null;
    if (action === 'pair') clearBtPairPrompt(kind); // the pairing ended — its question / shown code goes
    if (devices) {
        st.list = devices;
        sortBtList(st.list);
    }
    if (settingsView === viewFor(kind)) {
        const idx = st.list.findIndex((d) => d.mac === mac);
        st.focusIndex = idx !== -1 ? idx : Math.min(st.focusIndex, Math.max(0, st.list.length - 1));
        renderBtDeviceList(kind);
    }
    if (kind === 'controller') {
        // the fresh controller list for the home-screen badge too (type + battery)
        setCtrlBtItems(st.list);
        renderControllerStatus();
    }
    const okKey = { connect: 'toast.btConnected', disconnect: 'toast.btDisconnected', pair: 'toast.btPaired' }[action] || 'toast.btConnected';
    const failKey = canceled ? 'toast.btPairCanceled'
        : { connect: 'toast.btConnectFailed', disconnect: 'toast.btDisconnectFailed', pair: 'toast.btPairFailed' }[action] || 'toast.btConnectFailed';
    showStatus(tr('toast.bt', { name: name || mac, status: tr(success ? okKey : failKey) }), !success);
    if (action === 'pair' && success && settingsView === viewFor(kind)) {
        // after a successful pairing the item of the found list is already among the paired ones
        st.found = (st.found || []).filter((f) => f.mac !== mac);
        renderBtDeviceList(kind);
    }
});

// The pairing agent's question (PIN / passkey / code) — settings-bt-pair.js.
window.launcher.onBtPairRequest((req) => onBtPairRequest(req));

window.launcher.onBtScanResult(({ kind, ok, found }) => {
    const st = btState[kind];
    st.scanning = false;
    st.found = ok ? (found || []) : [];
    if (settingsView === viewFor(kind)) {
        if (!ok) showStatus(tr('toast.btScanFailed'), true);
        else if (!st.found.length) showStatus(tr('toast.btScanEmpty'));
        renderBtDeviceList(kind);
    }
});

// --- Preferences (lib/prefs.js PREFS): ONE push `pref-changed` { key, ok, value } for every key ---
// A factory view (settings-toggle.js `PREF_VIEWS` — the on/off switches and numeric pickers) handles its own push (the confirmed value +
// the toast); the other keys are here. `value` is the STORED value — on a failed write the old one, so an optimistic UI reverts.
const PREF_PUSH = {
    appAutoUpdate: (value, ok) => onAppAutoUpdatePref(value, ok),
    // RetroArch's "one entry per game" (the card menu's switch, renderer/home/card-menu.js).
    retroOneVariant: (value, ok) => onRetroOneVariantPref(value, ok),
    // A language switch (another window / a hand config edit may fire it too): the visible tr()-based surfaces are redrawn
    // (applyLanguageEverywhere in settings-language.js).
    language: (value, ok) => {
        if (!ok) return;
        setActiveLanguage(value);
        applyLanguageEverywhere();
    },
    uiScale: (value, ok) => {
        applyUiScale(value);
        if (settingsView === 'ui-scale') renderUiScaleView();
        const labelKey = { small: 'sv.uiScaleSmall', normal: 'sv.uiScaleNormal', large: 'sv.uiScaleLarge' }[value] || 'sv.uiScaleNormal';
        showStatus(ok ? tr('toast.uiScale', { size: tr(labelKey) }) : tr('toast.uiScaleFailed'), !ok);
    },
    feedback: (value, ok) => {
        applyFeedbackState(value);
        renderFeedbackViews();
        if (settingsView === 'accessibility') renderAccessibilityView();
        refreshSettingsItemsIfShown();
        // The 6 switches of the `feedback` key live in 3 places ("Navigation sound", "Controller rumble", "Accessibility") — a generic
        // "saved" toast.
        showStatus(ok ? tr('toast.feedback') : tr('toast.feedbackFailed'), !ok);
    },
    mainController: (value, ok) => {
        // The button labels follow the type of the main controller (renderer/controller/controller-labels.js).
        setMainControllerType(value && value.type);
        if (settingsView === 'main-controller') {
            setMainControllerCurrentMac(value && value.mac ? value.mac.toUpperCase() : null);
            mainControllerView.render();
        }
        const name = value ? (value.name || value.mac) : tr('toast.mainControllerAny');
        showStatus(ok ? tr('toast.mainController', { name }) : tr('toast.mainControllerFailed'), !ok);
    },
    // Individually hidden games: main's echo after every save (on a failed save it carries the stored list back).
    hiddenGames: (value, ok) => {
        applyHiddenGamesFromMain(value);
        if (!ok) showStatus(tr('toast.hiddenGamesFailed'), true);
    },
    protonDefaults: (value, ok) => onProtonDefaultsPush(value, ok), // settings-proton.js
};

window.launcher.onPrefChanged(({ key, ok, value }) => {
    if (PREF_VIEWS[key]) PREF_VIEWS[key].onPrefPush(value, ok);
    else if (PREF_PUSH[key]) PREF_PUSH[key](value, ok);
});

// The `feedback` config key → `feedbackState` (renderer/feedback.js) + its `<html>` / repeat / screen-reader side effects.
function applyFeedbackState(value) {
    if (value) setFeedbackState(normalizeFeedback(value));
    applyMotionPref();
    applyContrastPref();
    applyRepeatPref();
    applyScreenReaderPref();
}

// Initial loads: the feedback switches, the UI size, the hidden games (not only when the Games panel opens — the sidebar games view's
// details can hide a game before that), and the numeric pickers (so their renderer-side effect — screensaver / L1/R1 step / ○ hold —
// uses the saved value from the first minute).
window.launcher.getPref('feedback').then(applyFeedbackState).catch(ignoreError);
window.launcher.getPref('uiScale').then((id) => applyUiScale(id)).catch(ignoreError);
window.launcher.getPref('hiddenGames').then(applyHiddenGamesFromMain).catch(ignoreError);
for (const view of Object.values(PREF_VIEWS)) if (view.load) view.load().catch(ignoreError);

// "Monitors and TV (CEC)": the toggle writes immediately, this is the feedback.
window.launcher.onOutputBehaviorChanged((payload) => {
    if (payload && payload.ok) {
        setObConfig({
            keepOtherMonitors: !!payload.keepOtherMonitors,
            standbyOnExit: !!payload.standbyOnExit,
            cecPowerOn: payload.cecPowerOn !== false,
        });
        renderOutputBehaviorView();
    }
    showStatus(payload && payload.ok ? tr('toast.outputBehavior') : tr('toast.outputBehaviorFailed'), !(payload && payload.ok));
});

// "TV mode: close": every change writes immediately, this is the feedback (+ the saved lists back into the open subview). A native name
// main refused (not a plain process name / a protected system process) gets its own error toast.
window.launcher.onTvModeChanged((payload) => {
    const ok = !!(payload && payload.ok);
    const refused = ok && Array.isArray(payload.rejected) ? payload.rejected[0] : null;
    if (refused) {
        showStatus(tr(refused.reason === 'protected' ? 'toast.tvNativeProtected' : 'toast.tvNativeInvalid', { name: refused.name }), true);
    } else {
        showStatus(ok ? tr('toast.tvMode') : tr('toast.tvModeFailed'), !ok);
    }
    applyTvModeChanged(payload);
});

// Emulator setup: RetroArch's background scan of the game folder finished (renderer/settings/settings-emu-setup.js).
window.launcher.onEmuSetupChanged((data) => onEmuSetupChanged(data));

// "melonDS ROM folders" — add/remove already rendered locally (optimistically), this only signals the save's success/failure.
window.launcher.onMelondsRomDirsChanged((payload) => {
    if (!payload || payload.ok) return;
    showStatus(tr('toast.melondsRomDirsFailed'), true);
});
