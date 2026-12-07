// Gamepad: the skeleton of the main poll loop, launch + watchdog, PC volume buttons, the GLOBAL home-screen buttons (Select = Settings,
// Start = system menu, ○ tap/hold). Reading the pads (merge-all + the left stick as D-pad) is renderer/controller/controller-read.js, the
// PS combos (PS + ○/△/□) renderer/controller/ps-combo.js. The home screen's own navigation is `homeView.handleInput(gp)`
// (renderer/sidebar/). STARTING pollGamepad happens in renderer/main.js. Background: docs/dev/renderer/input.md

import { changelogPanel, handleChangelogInput } from './changelog.js';
import { BTN, HOLD_MS, edge, edgeHold } from './controller/controller-edge.js';
import { noteActivePadType } from './controller/controller-labels.js';
import { DEADZONE, aggregatePad, detectActivePadType, foldLeftStick, getPads } from './controller/controller-read.js';
import { detectPsCombos, handlePsCombo, maskChordButtons } from './controller/ps-combo.js';
import { feedback } from './feedback.js';
import { gamesDetails, handleGameDetailsInput } from './games-panel/games-panel-details.js';
import { gamesFilter, handleGamesFilterInput } from './games-panel/games-panel-filter.js';
import { gamesPanel, handleGamesPanelInput, startGameLaunch } from './games-panel/games-panel.js';
import { cardMenu, handleCardMenuInput } from './home/card-menu.js';
import { checkIdle } from './home/idle.js';
import { handleQuickPowerInput, openQuickPowerMenu, quickPower } from './home/quick-power.js';
import { tr } from './i18n/i18n.js';
import { handleKeyboardInput, keyboardPanel } from './keyboard.js';
import { handleLauncherInstallInput, launcherInstall } from './launcher-install.js';
import { hideExitProgress, hideLoading, loadingReturning, setLoadingCancelProgress, showExitLabel, showLoading, updateExitProgress, volumeStep } from './overlays.js';
import { handleSettingsInput, openSettings, openSettingsView, settingsPanel } from './settings/settings.js';
import { handleSetupWizardInput, setupWizard } from './setup-wizard/setup-wizard.js';
import { LOG_JUMP_MS, activeSessionInfo, buttonStates, homeView, isLaunching, launchErrorAt, launchers, setIsLaunching, setLaunchErrorAt } from './state.js';
import { showStatus } from './toast.js';
import { ignoreError } from './util.js';

// Launching a launcher by id (the sidebar's launcher grids / launcher popup). A running launcher is not started again, main
// only switches to its window — the loading overlay reflects that too.
export function launchLauncher(appId) {
    if (isLaunching) return; // double-launch guard
    const launcher = launchers.find((l) => l.id === appId);
    if (!launcher) return;
    feedback('launch');
    setIsLaunching(true);
    showLoading(launcher.name, launcher.running ? tr('verb.switch') : tr('verb.launching'), launcher.id);
    window.launcher.launch(appId);
    armLaunchWatchdog();
}

// The Games strip's "back to it" tile: brings the running game's window forward (main activates it + hides the launcher).
export function resumeRunningGame() {
    feedback('launch');
    window.launcher.resumeActiveSession().then((res) => {
        if (res && res.ok && !res.activated) showStatus(tr('toast.resumeNoWindow'));
    }).catch(ignoreError);
}

// Launching a "recently played" / favorite entry (the sidebar's game strips). Builds on the shared `startGameLaunch()`
// (games-panel.js): `params`/`kind` come from the `recentGames` entry (steam/retroarch: derived by main from the launcher's OWN "recently
// played" data; heroic: stored).
export function launchRecentGame(entry) {
    if (!entry) return;
    startGameLaunch({ kind: entry.kind, params: entry.params, name: entry.name, cover: entry.cover });
}

// Gamepad handling
//
// Merge-all: we do not follow one designated pad, but read ALL connected controllers every frame (aggregatePad), and a button/axis from
// any of them drives the UI. So several pads work at once, and after returning from a launcher every pad is live as soon as Chromium
// exposes them again - we do not depend on the `gamepadconnected` event firing again. The left stick arrives as D-pad buttons
// (`foldLeftStick`, controller-read.js) — no handler reads `gp.axes`.
let volumeButtonStates = {};
let circleHoldStart = null;
/** @param {typeof circleHoldStart} v */
export function setCircleHoldStart(v) { circleHoldStart = v; }
// `buttonStates` (edge-trigger state of the main nav) + `isLaunching` are written from SEVERAL files (settings.js/games-panel.js on
// panel close, games-panel.js on launch) → renderer/state.js.

// Idle-screensaver activity timestamp (see renderer/home/idle.js checkIdle()). Any button OR stick movement is "activity", not only
// input crossing the navigation threshold.
export let lastInputAt = Date.now();
/** @param {typeof lastInputAt} v */
export function setLastInputAt(v) { lastInputAt = v; }

function noteActivity(gp) {
    const anyButton = gp.buttons.some((b) => b.pressed);
    const anyAxis = gp.axes.some((a) => Math.abs(a) > DEADZONE);
    if (anyButton || anyAxis) lastInputAt = Date.now();
}

// Rate switch of the main pollGamepad rAF loop: after 2 s without pad input (focused but idle — e.g. in front of an OLED TV) 60→~15
// fps, so getPads/aggregatePad/checkIdle do not spin needlessly. On the first pad delta (noteActivity → lastInputAt) the next tick
// switches back to rAF immediately, so navigation responsiveness is unaffected (max ~66 ms delay to the first button press). With a
// hidden window (a game is running) it stays rAF — the browser pauses that by itself, while a setTimeout would keep spinning at 15 fps.
const IDLE_POLL_MS = 2000;
const IDLE_POLL_INTERVAL_MS = 66; // ~15 fps

export function shouldThrottlePoll(hidden, lastInputAtMs, nowMs, idleMs) {
    return !hidden && nowMs - lastInputAtMs > idleMs;
}

function pollNext() {
    if (shouldThrottlePoll(document.hidden, lastInputAt, Date.now(), IDLE_POLL_MS)) {
        setTimeout(pollGamepad, IDLE_POLL_INTERVAL_MS);
    } else {
        requestAnimationFrame(pollGamepad);
    }
}

// Launch watchdog: if the launched app does not take over the screen AND neither `app-closed` nor `app-error` arrives (the `child` died
// without firing either event, or main's `bringToFront` timer got lost), `isLaunching` would stay `true` forever -> the start of
// `pollGamepad()` blocks and the UI freezes. This releases it.
let launchWatchdog = null;
export const LAUNCH_WATCHDOG_MS = 45000;

function clearLaunchWatchdog() {
    if (launchWatchdog) { clearTimeout(launchWatchdog); launchWatchdog = null; }
}

export function armLaunchWatchdog() {
    clearLaunchWatchdog();
    launchWatchdog = setTimeout(() => {
        launchWatchdog = null;
        if (!isLaunching) return;
        // The launcher window is hidden → the app took over the screen, keep waiting (the return is handled by app-closed / bringToFront).
        if (document.hidden) { armLaunchWatchdog(); return; }
        setIsLaunching(false);
        hideLoading();
        // The game is alive (the launcher only came back in front of it): not a "failed launch" — the Games strip's "back to it" tile takes you back.
        if (activeSessionInfo) { homeView.onSessionChanged(); return; }
        showStatus(tr('toast.launchFailed'), true);
    }, LAUNCH_WATCHDOG_MS);
}

export function endLaunching() {
    setIsLaunching(false);
    clearLaunchWatchdog();
}

// Cancelling a launch on the loading screen: while the launcher is still visible (`isLaunching`), holding ○
// for `LAUNCH_CANCEL_HOLD_MS` cancels the launch — main stops its own spawned process (if still alive) and the launcher comes back.
// Own hold state; the main nav branch does not run meanwhile.
const LAUNCH_CANCEL_HOLD_MS = 1000;
let launchCancelHoldStart = null;

function handleLaunchCancelInput(gp) {
    // The game already exited and the launcher is on its way back (overlays.js showLoadingReturning): nothing left to cancel.
    if (loadingReturning || !gp.buttons[BTN.circle]?.pressed) {
        if (launchCancelHoldStart !== null) { launchCancelHoldStart = null; setLoadingCancelProgress(0); }
        return;
    }
    if (launchCancelHoldStart === null) launchCancelHoldStart = performance.now();
    const ratio = (performance.now() - launchCancelHoldStart) / LAUNCH_CANCEL_HOLD_MS;
    if (ratio < 1) { setLoadingCancelProgress(ratio); return; }
    launchCancelHoldStart = null;
    setLoadingCancelProgress(0);
    feedback('back');
    window.launcher.cancelLaunch().then((res) => {
        if (res && res.killed === false) showStatus(tr('toast.launchCancelledLeft'));
    }).catch(ignoreError);
}

// How long ○ must be held to exit TV mode — Settings → TV mode → "TV-mode exit time" (`tvExitHold` pref, s); loaded by
// renderer/ipc.js. Deliberately has no "off" value: this is the only controller exit path from TV mode.
export let circleHoldMs = 5000;
/** @param {typeof circleHoldMs} v */
export function setCircleHoldMs(v) { circleHoldMs = v; }

export function handleVolumeButtons(gp) {
    edge(volumeButtonStates, 'l1', gp.buttons[BTN.l1]?.pressed, () => window.launcher.changeVolume(-volumeStep));
    edge(volumeButtonStates, 'r1', gp.buttons[BTN.r1]?.pressed, () => window.launcher.changeVolume(volumeStep));
}

// gamepaddisconnected: deliberately no handler. pollGamepad() reads the list of connected pads fresh every frame, so a pad
// disconnecting does not affect the others and no controller state gets stuck. The `gamepadconnected` + `focus` listeners are wired
// by renderer/main.js (the app's entry; this file stays free of top-level DOM access).

// Open popups in PRIORITY order (topmost first) — ONE table walked by pollGamepad() so that only the TOPMOST open overlay gets the
// button press in a frame. `isOpen`/`handle` are CLOSURES: the array is built at the top of the file, while the referenced modules
// (settings.js, keyboard.js, …) may evaluate later (import cycles) — a direct reference would hit their TDZ, a closure only reads on call. The keydown
// fallback of `renderer/main.js` does NOT read this table. Background: docs/dev/renderer/overview.md#overlays-createoverlay-and-overlay_stack
export const OVERLAY_STACK = [
    { isOpen: () => keyboardPanel.isOpen(), handle: (gp) => handleKeyboardInput(gp) },
    { isOpen: () => setupWizard.isOpen(), handle: (gp) => handleSetupWizardInput(gp) },
    { isOpen: () => changelogPanel.isOpen(), handle: (gp) => handleChangelogInput(gp) },
    { isOpen: () => launcherInstall.isOpen(), handle: (gp) => handleLauncherInstallInput(gp) },
    { isOpen: () => settingsPanel.isOpen(), handle: (gp) => handleSettingsInput(gp) },
    // The source filter popup and the game details view open ABOVE the Games panel.
    { isOpen: () => gamesFilter.isOpen(), handle: (gp) => handleGamesFilterInput(gp) },
    { isOpen: () => gamesDetails.isOpen(), handle: (gp) => handleGameDetailsInput(gp) },
    { isOpen: () => gamesPanel.isOpen(), handle: (gp) => handleGamesPanelInput(gp) },
    { isOpen: () => cardMenu.isOpen(), handle: (gp) => handleCardMenuInput(gp) },
    // The home screen's own popups (homeView.overlays — e.g. the sidebar's section popup).
    { isOpen: () => homeView.overlays.some((o) => o.isOpen()), handle: (gp) => homeView.overlays.find((o) => o.isOpen()).handle(gp) },
    { isOpen: () => quickPower.isOpen(), handle: (gp) => handleQuickPowerInput(gp) },
];

// The startup splash (#bootSplash, renderer/boot/boot-splash.js) covers the UI: while it is up NO pad input reaches the UI behind it (not
// even L1/R1 or a PS combo). A NEW press asks it to skip to its final frame (a `splash-skip` DOM event — the boot script is outside the
// bundle). After it is gone, the input stays blocked until every button/stick is released, so the press that skipped it does not act on the
// home screen / the setup wizard (the sticks do not count — see below). Returns true while the input is blocked; once released, the gate stays open for good.
let splashGateOpen = false;
let splashPrevPressed = false;
export function splashBlocksInput(gp) {
    if (splashGateOpen) return false;
    // buttons only: a drifting stick / a trigger axis resting at -1 would keep the gate shut for good
    const anyPressed = !!gp && gp.buttons.some((b) => b && b.pressed);
    const splash = document.getElementById('bootSplash');
    if (splash) {
        if (anyPressed && !splashPrevPressed) splash.dispatchEvent(new Event('splash-skip'));
        splashPrevPressed = anyPressed;
        return true;
    }
    if (anyPressed) return true;
    splashGateOpen = true;
    return false;
}

// ○ on the home screen: a SHORT press (released within `HOLD_MS`) = `homeView.onBack()` (back / open the menu); held for `circleHoldMs` (default 5 s) = TV-mode exit, with the progress bar from `HOLD_MS` on (a tap does not flash
// it). The tap only counts a press that STARTED on the home screen: the overlays sync `buttonStates` (HOME_EDGE_KEYS) on close, so the ○
// that closed a panel is not a tap here (`edgeHold` ignores a button already held on entry).
export function handleHomeCircle(gp) {
    const circleBtn = !!gp.buttons[BTN.circle]?.pressed;
    edgeHold(buttonStates, 'circle', circleBtn, () => homeView.onBack(), () => true);
    if (!circleBtn) {
        circleHoldStart = null;
        hideExitProgress();
        return;
    }
    if (!circleHoldStart) circleHoldStart = Date.now();
    const elapsed = Date.now() - circleHoldStart;
    if (elapsed >= circleHoldMs) {
        circleHoldStart = null;
        hideExitProgress();
        showExitLabel();
        window.launcher.exitTvMode();
    } else if (elapsed >= HOLD_MS) {
        updateExitProgress(elapsed / circleHoldMs);
    }
}

export function pollGamepad() {
    // Idle watching ALWAYS runs, regardless of the main nav/Settings/Games panel state (like the volume buttons) - see
    // renderer/home/idle.js checkIdle().
    const padsNow = getPads();
    const gpForIdle = aggregatePad(padsNow);
    if (gpForIdle) {
        noteActivity(gpForIdle);
        // The button labels follow the type of the last active pad (controller-labels.js).
        const activeType = detectActivePadType(padsNow);
        if (activeType) noteActivePadType(activeType);
    }
    checkIdle();

    if (splashBlocksInput(gpForIdle)) {
        pollNext();
        return;
    }

    if (!isLaunching) {
        // PS combo: per-pad (NOT aggregated) detection, then masking of the chord buttons BEFORE the aggregate reaches the nav/panel logic —
        // see the "PS combo" section above. This branch runs from everywhere (main card view AND any open popup).
        const { fired: psCombosFired, heldIndices: psHeldIndices } = detectPsCombos(padsNow);
        for (const c of psCombosFired) handlePsCombo(c);
        // The left stick is folded into the D-pad HERE, once — every overlay / home handler below gets it as ▲▼◀▶.
        const gp = foldLeftStick(aggregatePad(maskChordButtons(padsNow, psHeldIndices)));
        if (gp) {
            // L1/R1 work in every mode (main nav or an open panel)
            handleVolumeButtons(gp);
        }
        if (gp) {
            // Open popup (keyboard/wizard/"What's new"/installer/Settings/source filter/Games panel/card menu/quick system menu) — only the
            // TOPMOST gets the button press (OVERLAY_STACK, see above).
            for (const overlay of OVERLAY_STACK) {
                if (overlay.isOpen()) {
                    overlay.handle(gp);
                    pollNext();
                    return;
                }
            }
            // The home screen's own navigation (renderer/state.js `homeView`).
            homeView.handleInput(gp);
            // A standalone PS press on the home screen is DELIBERATELY a no-op (closing moved to the PS+Circle combo, see "PS combo").
            // Share/View (buttons[8]) → Settings. After a failed launch (`launchErrorAt`), for `LOG_JUMP_MS` it goes straight to the Log.
            edge(buttonStates, 'select', gp.buttons[BTN.select]?.pressed, () => {
                feedback('nav');
                if (Date.now() - launchErrorAt < LOG_JUMP_MS) { setLaunchErrorAt(0); openSettingsView('log'); } else openSettings();
            });
            // Start/Options/Menu (buttons[9]) → quick system menu (renderer/home/quick-power.js).
            edge(buttonStates, 'start', gp.buttons[BTN.start]?.pressed, () => {
                feedback('nav'); openQuickPowerMenu();
            });
            handleHomeCircle(gp);
        }
    } else if (gpForIdle) {
        handleLaunchCancelInput(gpForIdle);
    }
    pollNext();
}
