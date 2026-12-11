// Main → renderer answers to a Settings action: the self-update, the backups / imports, system commands, the sleep timer, the audio
// output, the monitor switch, the output / TV-mode options, the emulator setup and the melonDS folders — a toast + the open view redrawn.

import { tr } from '../i18n/i18n.js';
import { onAppUpdatesChanged } from '../settings/launchers/settings-app-updates.js';
import { onEmuSetupChanged } from '../settings/games/settings-emu-setup.js';
import { renderOutputBehaviorView, setObConfig } from '../settings/output/settings-output-behavior.js';
import { onSaveBackupDone, onSaveRestoreDone } from '../settings/system/settings-save-backup.js';
import { onSettingsImportFailed } from '../settings/system/settings-transfer.js';
import { renderSleepTimerView, setSleepTimerEndsAt, setSleepTimerMinutes, sleepTimerMinutes } from '../settings/system/settings-sleep-timer.js';
import { endMonitorConfirm, endMonitorSwitching, renderStartupOutput, startMonitorConfirm, startupConfig } from '../settings/output/settings-startup.js';
import { applyTvModeChanged } from '../settings/output/settings-tv-mode.js';
import { renderUpdateProgress, renderUpdateView, setUpdateInProgress, setUpdateStatus, updateInProgress } from '../settings/system/settings-update.js';
import { settingsView } from '../settings/settings.js';
import { showStatus } from '../toast.js';
import { ignoreError } from '../util.js';

// Subscribes the Settings answers and loads the sleep timer's state (called once by renderer/ipc.js) — one group per Settings area.
export function wireSettingsPushes() {
    wireUpdatePushes();
    wireSleepTimerPushes();
    wireOutputPushes();
    wireGameSettingsPushes();
}

// System: the self-update, the background launcher updates, the save / config backups, the settings import, a refused system command.
function wireUpdatePushes() {
    // `git pull --ff-only` failed (the relaunch did not happen) — release the "update in progress" screen and show a toast. `status`: the
    // view's new state when main knows it (`dirty`: a file changed since the check). See renderer/settings/system/settings-update.js.
    window.launcher.onUpdateFailed(({ message, status }) => {
        setUpdateInProgress(false);
        if (settingsView === 'update') {
            setUpdateStatus(status || { state: 'error', message });
            renderUpdateView();
        }
        showStatus(tr('toast.updateFailed'), true);
    });
    // Self-update phase change — after the git pull, IF package.json/package-lock.json are affected too, main runs npm install automatically;
    // this push signals that the "UPDATE IN PROGRESS…" screen text should change. See settings-update.js.
    window.launcher.onApplyUpdateProgress(({ phase }) => {
        if (settingsView === 'update' && updateInProgress) renderUpdateProgress(phase);
    });
    // The background launcher update started / finished (renderer/settings/launchers/settings-app-updates.js).
    window.launcher.onAppUpdatesChanged((s) => onAppUpdatesChanged(s));
    // The game save backup finished / failed (renderer/settings/system/settings-save-backup.js).
    window.launcher.onSaveBackupDone((res) => onSaveBackupDone(res));
    window.launcher.onSaveRestoreDone((res) => onSaveRestoreDone(res));
    window.launcher.onSettingsImportFailed(() => onSettingsImportFailed());
    // Restoring a config backup failed (the relaunch did not happen) — see renderer/settings/system/settings-config-backups.js.
    window.launcher.onConfigRestoreFailed(() => showStatus(tr('toast.configRestoreFailed'), true));
    // A system command (power off/reboot/sleep) did not run — typically polkit refused it (on another machine where the user has no active
    // local session). See settings-system.js.
    window.launcher.onSystemActionFailed(() => showStatus(tr('toast.systemActionFailed'), true));
}

// Sleep timer — session-only, main stores it. Initial query (e.g. the state of a timer armed before the panel opened) + the feedback of
// `set-sleep-timer`.
function wireSleepTimerPushes() {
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
    window.launcher.onSleepTimerWarning(() => showStatus(tr('toast.sleepTimerWarning'), true, { overIdle: true }));
}

// Output: the audio output, the monitor switch and its "Keep?" revert, the monitor / CEC options, the TV-mode lists.
function wireOutputPushes() {
    window.launcher.onAudioSinkChanged(applyAudioSinkChanged);
    window.launcher.onMonitorConfigChanged(applyMonitorConfigChanged);
    window.launcher.onMonitorConfigReverted(applyMonitorConfigReverted);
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
}

// A sink switched by hand — or by main after a monitor change (`startupFollowed`: the startup sink was another monitor's and now is the new
// one's; `startupOrphan`: it is another monitor's and the new one has none) — both warnings (lib/output/startup-sink-follow.js).
/** @param {{ success: boolean, description?: string, name?: string, startupFollowed?: boolean, startupOrphan?: boolean }} p */
function applyAudioSinkChanged({ success, description, name, startupFollowed, startupOrphan }) {
    if (startupOrphan) { showStatus(tr('toast.startupSinkOrphan'), true); return; }
    if (!success) { showStatus(tr('toast.audioFailed'), true); return; }
    if (!startupFollowed) { showStatus(tr('toast.audio', { name: description || name })); return; }
    showStatus(tr('toast.startupSinkFollowed', { name: description || name }), true);
    startupConfig.sink = name;
    if (settingsView === 'startup-output') renderStartupOutput();
}

/** @param {{ success: boolean, label?: string, name?: string, confirmMs?: number }} p */
function applyMonitorConfigChanged({ success, label, name, confirmMs }) {
    endMonitorSwitching(); // clears the "SWITCHING…" marker, selectable again (renderer/settings/output/settings-startup.js)
    if (success) {
        if (settingsView === 'startup-output') startupConfig.monitor = name;
        // The chosen monitor was not active → "Keep?" countdown; the toast only comes on confirmation.
        if (confirmMs) startMonitorConfirm(label || name, confirmMs);
        else showStatus(tr('toast.startupMonitor', { name: label || name }));
    } else {
        showStatus(tr('toast.startupMonitorFailed'), true);
    }
    if (settingsView === 'startup-output') renderStartupOutput();
}

// The "Keep?" countdown expired / was declined with ○ — main has already reverted.
/** @param {{ name?: string, error?: string, kept?: boolean }} p */
function applyMonitorConfigReverted({ name, error, kept }) {
    endMonitorConfirm();
    endMonitorSwitching();
    if (settingsView === 'startup-output') {
        startupConfig.monitor = name || null;
        renderStartupOutput();
    }
    // `kept`: the previous output (e.g. the TV turned off meanwhile) was not available — the visible one stays.
    if (kept) showStatus(tr('toast.monitorRevertKept', { name: name || '' }), true);
    else showStatus(tr(error ? 'toast.monitorRevertFailed' : 'toast.monitorReverted'), !!error);
}

// Games: RetroArch's background scan of the game folder finished; the melonDS folders' save failed (add/remove is already rendered locally).
function wireGameSettingsPushes() {
    window.launcher.onEmuSetupChanged((data) => onEmuSetupChanged(data));
    window.launcher.onMelondsRomDirsChanged((payload) => {
        if (!payload || payload.ok) return;
        showStatus(tr('toast.melondsRomDirsFailed'), true);
    });
}
