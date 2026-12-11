// Renderer entry point: starts the initial queries + DOM event wiring + starts the gamepad poll loop + the keyboard fallback. The home
// screen is reached ONLY via `homeView` (renderer/state.js).

import { changelogPanel, closeChangelog, maybeShowChangelog } from './changelog.js';
import { BTN, synthPadFrame } from './controller/controller-edge.js';
import { setControllerTypeChangeHandler, setMainControllerType } from './controller/controller-labels.js';
import {
    pollControllerStatus, renderControllerStatus, scheduleControllerSettlePolls, startControllerStatus,
} from './controller/controller-status.js';
import { OVERLAY_STACK } from './overlay-stack.js';
import { reportClientError } from './errors.js';
import { tickClock } from './format.js';
import { pollGamepad } from './gamepad.js';
import { refreshFrameGenGames } from './games-panel/games-panel-frame-gen.js';
import { refreshMangohudGames } from './games-panel/games-panel-mangohud.js';
import { refreshProtonGames } from './games-panel/games-panel-proton.js';
import { renderGamesPanelHint } from './games-panel/games-panel-render.js';
import { gamesSearchKey } from './games-panel/games-panel-search.js';
import { refreshCustomGameSourceIds } from './games-panel/games-panel-sources.js';
import { refreshSteamEnvGames } from './games-panel/games-panel-steam-env.js';
import { gamesPanel } from './games-panel/games-panel.js';
import { sendHeartbeat } from './heartbeat.js';
import { cardMenu, handleCardMenuInput } from './home/card-menu.js';
import { notifyConfigRecovery } from './home/config-recovery-toast.js';
import { startDownloadStatus } from './home/download-status.js';
import { notifyMissingHostCommands } from './home/host-commands-toast.js';
import { onLauncherBlur } from './home/idle.js';
import { loadSeenTips, showTipOnce } from './home/tips.js';
import { applyStaticLabels } from './i18n/i18n-static-labels.js';
import { setActiveLanguage, tr } from './i18n/i18n.js';
import { kbKey, keyboardPanel } from './keyboard/keyboard.js';
import { handleLauncherInstallInput, launcherInstall } from './launcher-install.js';
import { onLauncherRefocus } from './launching.js';
import { handleSettingsInput, settingsPanel } from './settings/settings.js';
import { openSetupWizard, setupWizard, wizKey } from './setup-wizard/setup-wizard.js';
import { homeView, isLaunching, setActiveSessionInfo, setLaunchers, setTvCaps } from './state.js';
import { showStatus } from './toast.js';
import { FALLBACK_ICON, ignoreError } from './util.js';

// The active language (`language` config key). It must be known BEFORE the first card render: the card labels ("Games", the press
// hint, the badges) go through tr(), and a card drawn before the language arrived would stay in the default language until a switch.
const languageReady = window.launcher.getPref('language').then((lang) => setActiveLanguage(lang)).catch(ignoreError);

// Launcher list from the main process (IPC) — from the customLaunchers config key, ordered.
async function initLaunchers() {
    setLaunchers(await window.launcher.getLaunchers());
    await languageReady;
    homeView.init();
    // Startup timeline (lib/startup/startup-timeline.js): home screen drawn — reported on the NEXT frame, so the browser has actually painted it.
    requestAnimationFrame(() => window.launcher.reportStartupMark('launchersRendered'));
}
// An explicit `.catch()` — an IPC error here would take the whole card list, so the fatal overlay (reload/quit) is appropriate, but
// the context label should be 'initLaunchers', not the implicit global 'unhandledrejection' (every fire-and-forget Promise needs a
// `.catch()` so the generic unhandledrejection handler does not catch it).
initLaunchers().catch((err) => reportClientError('initLaunchers', err));
// The launchers with a custom ROM source — for the card menu's "Open games" row.
refreshCustomGameSourceIds().catch(ignoreError);
// The cover badges (renderer/games-panel/games-panel-badges.js): frame generation (the duck), the overlay, the Proton switches.
refreshFrameGenGames().catch(ignoreError);
refreshMangohudGames().catch(ignoreError);
refreshProtonGames().catch(ignoreError);
refreshSteamEnvGames().catch(ignoreError); // a Steam game's badges show only with the env wrapper in its launch option

// Launcher icon loader (util.js launcherLoaderHtml) and the download chips (home/download-status.js): a broken icon file → FALLBACK_ICON.
// The `error` event does not bubble but can be caught in the capture phase, so a component built with innerHTML needs no later hooking
// (and no inline `onerror`). The `data-fallback` marker guards against a loop if FALLBACK_ICON itself failed.
document.addEventListener('error', (e) => {
    const el = /** @type {HTMLImageElement} */ (e.target);
    if (el && el.tagName === 'IMG' && (el.classList.contains('loader-icon') || el.classList.contains('dl-icon')) && !el.dataset.fallback) {
        el.dataset.fallback = '1';
        el.src = FALLBACK_ICON;
    }
}, true);

// The bottom hint bar depends on two queries: the active language (`language` config) and the TV control capabilities (`tvCaps` —
// it does not affect the main-menu bar TODAY, but the CEC switch of the output-behavior settings needs it). One render once BOTH
// have arrived (no flicker on the bar).
Promise.allSettled([
    languageReady,
    window.launcher.getTvCapabilities().then((caps) => { setTvCaps(caps || { cec: false }); }),
]).then(() => { applyStaticLabels(); homeView.renderHints(); }).catch((err) => reportClientError('staticLabels', err));

// A corrupt config.json rescued at this start (lib/config/config-boot.js): one toast after the splash, in the active language — also
// over the setup wizard a clean start brings up (it explains why the launchers are gone).
languageReady.then(() => notifyConfigRecovery()).catch(ignoreError);

// First start: if the setup wizard has not run yet, bring it up (renderer/setup-wizard/setup-wizard.js).
window.launcher.getSetupState()
    .then((s) => {
        if (!s || !s.done) { openSetupWizard(false); return; }
        maybeShowChangelog(); // "What's new" panel after a self-update
        notifyMissingHostCommands(); // a toast if pactl / flatpak / … is missing (the wizard's Done step reports them itself)
    })
    .catch(ignoreError);

// Header clock: immediately + every minute (follows the minute rollover within ~10 s).
tickClock();
setInterval(tickClock, 10000);

// Home-screen controller badge: immediate render + BT poll, then a battery refresh every 30 s (only with a visible window).
// renderer/controller/controller-status.js.
startControllerStatus();
// The header's download chips (renderer/home/download-status.js): the push + the current state.
startDownloadStatus();

// First-use tips (renderer/home/tips.js): after loading the seen list, the home-screen tip with a small delay, if nothing opened
// meanwhile (panel / launch).
loadSeenTips().then(() => setTimeout(() => {
    if (homeView.tipId && !isLaunching && !OVERLAY_STACK.some((o) => o.isOpen())) showTipOnce(homeView.tipId);
}, 4000)).catch(ignoreError);

// A game already running meanwhile (the renderer reloaded / the launcher came back): the Games strip's "back to it" tile.
window.launcher.getActiveSession()
    .then((info) => { setActiveSessionInfo(info && info.name ? info : null); homeView.onSessionChanged(); })
    .catch(ignoreError);

// Button labels matching the controller type (renderer/controller/controller-labels.js): the configured type of the main controller
// wins; otherwise the type of the last active pad; fallback 'playstation'. On a type change the hint bar + the home screen are redrawn
// (the settings/games hints refresh in their own render anyway).
window.launcher.getPref('mainController')
    .then((c) => setMainControllerType(c && c.type))
    .catch(ignoreError);
setControllerTypeChangeHandler(() => {
    homeView.renderHints();
    homeView.render();
    if (gamesPanel.isOpen()) renderGamesPanelHint();
});

window.addEventListener('gamepadconnected', () => {
    showStatus(tr('toast.controllerConnected'));
    pollControllerStatus();
    scheduleControllerSettlePolls();
});

// For the badge: a pad disconnecting ONLY refreshes #controllerStatus - it does not affect pollGamepad's merge-all logic (which
// deliberately has no disconnect branch).
window.addEventListener('gamepaddisconnected', () => {
    renderControllerStatus();
    pollControllerStatus();
    scheduleControllerSettlePolls();
});

// When returning from a launcher, Chromium sometimes holds back the pads until a button press; a getGamepads() call on focus regain
// may "nudge" the state refresh.
// The same focus regain may mean the launcher came forward while the game still runs (renderer/gamepad.js `onLauncherRefocus`).
window.addEventListener('focus', () => { navigator.getGamepads(); pollControllerStatus(); onLauncherRefocus(); });

// The screensaver only counts with a focused window; the paused rAF loop of a hidden window would not notice a focus loss (see
// renderer/home/idle.js onLauncherBlur()).
window.addEventListener('blur', onLauncherBlur);

// Main's hang watchdog (lib/window/renderer-watchdog.js) disarms while the page is hidden (the rAF input loop is paused then) and re-arms
// when it shows again — tell it at once, not at the next periodic beat (renderer/heartbeat.js).
document.addEventListener('visibilitychange', () => sendHeartbeat());

// Start the gamepad poll loop (pollGamepad is defined in renderer/gamepad.js).
requestAnimationFrame(pollGamepad);

// Keyboard nav for the Settings subviews / the launcher menu: the existing input handler gets a synthetic pad "nudge" — a pressed frame +
// (setTimeout 0) a released frame, so the navList/edge logic runs exactly as with a controller (the release resets the edge state for the
// next press — without a controller pollGamepad does not call the handler that would do it).
function settingsKey(btnIndex) {
    handleSettingsInput(synthPadFrame(btnIndex, true));
    setTimeout(() => handleSettingsInput(synthPadFrame(btnIndex, false)), 0);
}

function cardMenuKey(btnIndex) {
    handleCardMenuInput(synthPadFrame(btnIndex, true));
    setTimeout(() => handleCardMenuInput(synthPadFrame(btnIndex, false)), 0);
}

// Keyboard fallback (debug / test) — the home screen's keys go to `homeView.handleKey` (its nav helpers are shared with its gamepad input).
document.addEventListener('keydown', (e) => {
    // On-screen keyboard open (renderer/keyboard/keyboard.js) — direct typing fallback.
    if (keyboardPanel.isOpen()) {
        // Ctrl+V / Shift+Insert = paste; other Ctrl/Meta combinations do NOT type a letter (AltGr may arrive as ctrl+alt on Linux — that is
        // a character, not a command).
        const cmd = (e.ctrlKey && !e.altKey) || e.metaKey;
        if ((cmd && e.key.toLowerCase() === 'v') || (e.shiftKey && e.key === 'Insert')) { e.preventDefault(); kbKey('paste'); }
        else if (cmd) { /* another command combination: no effect */ }
        else if (e.key === 'Enter') kbKey('confirm');
        else if (e.key === 'Escape') kbKey('cancel');
        else if (e.key === 'Backspace') kbKey('backspace');
        else if (e.key === 'ArrowUp') kbKey({ dir: 'up' });
        else if (e.key === 'ArrowDown') kbKey({ dir: 'down' });
        else if (e.key === 'ArrowLeft') kbKey({ dir: 'left' });
        else if (e.key === 'ArrowRight') kbKey({ dir: 'right' });
        else if (e.key.length === 1) kbKey(e.key);
        return;
    }
    // The setup wizard is open: the main nav is blocked, only the wizard steps (Esc = back).
    if (setupWizard.isOpen()) {
        if (e.key === 'ArrowDown') wizKey(1);
        if (e.key === 'ArrowUp') wizKey(-1);
        if (e.key === 'Enter' || e.key === ' ') wizKey('select');
        if (e.key === 'Escape') wizKey('back');
        return;
    }
    // The Settings panel is open: the main nav is blocked — the keys go to the existing handleSettingsInput() as a synthetic pad nudge
    // (settingsKey, below). For testing without a controller / emergency navigation next to a stuck controller.
    if (settingsPanel.isOpen()) {
        if (e.key === 'ArrowUp') settingsKey(BTN.up);
        else if (e.key === 'ArrowDown') settingsKey(BTN.down);
        else if (e.key === 'ArrowLeft') settingsKey(BTN.left);
        else if (e.key === 'ArrowRight') settingsKey(BTN.right);
        else if (e.key === 'Enter' || e.key === ' ') settingsKey(BTN.cross);
        else if (e.key === 'Escape') settingsKey(BTN.circle);
        return;
    }
    // "What's new" panel open: Enter/Space/Esc closes it.
    if (changelogPanel.isOpen()) {
        if (['Enter', ' ', 'Escape'].includes(e.key)) closeChangelog();
        return;
    }
    // Flatpak installer overlay open.
    if (launcherInstall.isOpen()) {
        const k = { ArrowUp: BTN.up, ArrowDown: BTN.down, Enter: BTN.cross, ' ': BTN.cross, Escape: BTN.circle }[e.key];
        if (k !== undefined) {
            handleLauncherInstallInput(synthPadFrame(k, true));
            setTimeout(() => handleLauncherInstallInput(synthPadFrame(k, false)), 0);
        }
        return;
    }
    // Card quick menu open: the main nav is blocked, only the menu steps.
    if (cardMenu.isOpen()) {
        if (e.key === 'ArrowUp') cardMenuKey(BTN.up);
        else if (e.key === 'ArrowDown') cardMenuKey(BTN.down);
        else if (e.key === 'Enter' || e.key === ' ') cardMenuKey(BTN.cross);
        else if (e.key === 'Escape') cardMenuKey(BTN.circle);
        return;
    }
    // Games panel open: typing on a physical keyboard goes into the live search (Backspace deletes, Esc clears the search). If it was not
    // handled (empty search / panel closed), the old fallback continues.
    if (gamesPanel.isOpen()) {
        let handled = false;
        if (e.key === 'Escape') handled = gamesSearchKey('clear');
        else if (e.key === 'Backspace') handled = gamesSearchKey('backspace');
        else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) handled = gamesSearchKey(e.key);
        if (handled) {
            e.preventDefault();
            return;
        }
    }
    if (homeView.handleKey(e)) return; // true = the home screen consumed it (Esc = back)
    if (e.key === 'Escape') window.launcher.quit();
});
