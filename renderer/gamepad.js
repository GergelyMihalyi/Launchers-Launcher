// Gamepad: the main poll loop (`pollGamepad`) — reads the pads once per frame and hands the ONE folded pad to the topmost open overlay
// (renderer/overlay-stack.js) or the home screen — with its rate, its parking while a game holds the screen, the PC volume
// buttons and the GLOBAL home-screen buttons (Select = Settings, Start = system menu, ○ tap/hold). Reading the pads (merge-all + the left
// stick as D-pad) is renderer/controller/controller-read.js, the PS combos (PS + ○/△/□) renderer/controller/ps-combo.js, the boot splash's
// input gate renderer/controller/splash-gate.js, a launch (start, watchdog, held-○ cancel) renderer/launching.js. The home screen's own
// navigation is `homeView.handleInput(gp)` (renderer/sidebar/). STARTING pollGamepad happens in renderer/main.js. Background:
// docs/dev/renderer/input.md

import { BTN, HOLD_MS, edge, edgeHold, syncEdge } from './controller/controller-edge.js';
import { noteActivePadType } from './controller/controller-labels.js';
import { DEADZONE, aggregatePad, foldLeftStick, getPads, padType, trackActivePad } from './controller/controller-read.js';
import { OVERLAY_STACK } from './overlay-stack.js';
import { detectPsCombos, handlePsCombo, maskChordButtons } from './controller/ps-combo.js';
import { splashBlocksInput } from './controller/splash-gate.js';
import { fatalOverlayVisible } from './errors.js';
import { feedback, setRumblePad } from './feedback.js';
import { heartbeatTick } from './heartbeat.js';
import { checkIdle } from './home/idle.js';
import { openQuickPowerMenu } from './home/quick-power.js';
import { handleLaunchCancelInput, resetLaunchCancelHold } from './launching.js';
import { hideExitProgress, showExitLabel, updateExitProgress, volumeStep } from './overlays.js';
import { openSettings, openSettingsView } from './settings/settings.js';
import { HOME_EDGE_KEYS, LOG_JUMP_MS, buttonStates, gameHoldsScreen, homeView, isLaunching, launchErrorAt, setLaunchErrorAt } from './state.js';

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
// input crossing the navigation threshold. On the MONOTONIC clock (`performance.now()`, like every idle `now`): a wall-clock jump — the
// NTP correction after boot, a changed system time — must not show the screensaver or suspend the machine without its warning.
export let lastInputAt = performance.now();
/** @param {typeof lastInputAt} v */
export function setLastInputAt(v) { lastInputAt = v; }

function noteActivity(gp) {
    const anyButton = gp.buttons.some((b) => b.pressed);
    const anyAxis = gp.axes.some((a) => Math.abs(a) > DEADZONE);
    if (anyButton || anyAxis) lastInputAt = performance.now();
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
    if (shouldThrottlePoll(document.hidden, lastInputAt, performance.now(), IDLE_POLL_MS)) {
        setTimeout(pollGamepad, IDLE_POLL_INTERVAL_MS);
    } else {
        requestAnimationFrame(pollGamepad);
    }
}

// Parked input: while a game holds the screen (renderer/state.js `gameHoldsScreen`) the loop reads no pad and does no idle work. The
// launcher window stays VISIBLE behind the game (lib/launch/launch-window.js), and a visible window's Gamepad API still sees every press
// made in the game — a held ○ would cancel the launch (= stop the game), ✕ would launch on the home screen. A slow tick only waits for the
// game to let go (`body.behind-game` pauses the CSS animations meanwhile); then the input waits for every button to be released
// (`holdUntilReleased`), so a press made in the game is not a fresh press here. A hidden window keeps rAF: the browser pauses it.
const PARKED_POLL_MS = 250;
let inputParked = false;
// The release wait after unparking, at most this long: a button still held from the game must not be a fresh press for ANY handler — the
// home / volume edges, an open overlay's own edge state, the PS combos' previous state (PS + ○ = quit), the hold ○ cancel. A stuck
// button / drifting stick cannot lock the UI: after the cap the held buttons become the starting state (the edges synced, the PS-combo
// state read), as the plain sync did before.
export const RELEASE_WAIT_MS = 1500;
let releaseWaitUntil = 0;

function parkInput() {
    if (inputParked) return;
    inputParked = true;
    document.body.classList.add('behind-game');
    resetLaunchCancelHold();
    circleHoldStart = null;
    hideExitProgress();
}

function unparkInput() {
    inputParked = false;
    document.body.classList.remove('behind-game');
    releaseWaitUntil = performance.now() + RELEASE_WAIT_MS;
}

// The press that woke the screensaver only wakes the screen — it waits for the release like a press made in a game (✕ would launch the
// focused game under the saver, ▲▼ move the focus).
function swallowWakePress() {
    releaseWaitUntil = performance.now() + RELEASE_WAIT_MS;
}

// true while the release wait (above) holds the input back.
function holdUntilReleased(padsNow) {
    if (!releaseWaitUntil) return false;
    const gp = foldLeftStick(aggregatePad(padsNow));
    const held = !!gp && gp.buttons.some((b) => b && b.pressed);
    if (held && performance.now() < releaseWaitUntil) return true;
    releaseWaitUntil = 0;
    if (held) {
        syncEdge(buttonStates, gp, HOME_EDGE_KEYS);
        syncEdge(volumeButtonStates, gp, ['l1', 'r1']);
        detectPsCombos(padsNow); // the held state becomes the previous one: no rising edge
    }
    return false;
}

// How long ○ must be held to exit TV mode — Settings → TV mode → "TV-mode exit time" (`tvExitHold` pref, s); loaded by
// renderer/ipc/pref-pushes.js. Deliberately has no "off" value: this is the only controller exit path from TV mode.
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

// ○ on the home screen: a SHORT press (released within `HOLD_MS`) = `homeView.onBack()` (back / open the menu); held for `circleHoldMs`
// (default 5 s) = TV-mode exit, with the progress bar from `HOLD_MS` on (a tap does not flash it). The tap only counts a press that
// STARTED on the home screen: the overlays sync `buttonStates` (HOME_EDGE_KEYS) on close, so the ○ that closed a panel is not a tap here
// (`edgeHold` ignores a button already held on entry).
export function handleHomeCircle(gp) {
    const circleBtn = !!gp.buttons[BTN.circle]?.pressed;
    edgeHold(buttonStates, 'circle', circleBtn, { onTap: () => homeView.onBack(), onHold: () => true });
    if (!circleBtn) {
        circleHoldStart = null;
        hideExitProgress();
        return;
    }
    if (!circleHoldStart) circleHoldStart = performance.now();
    const elapsed = performance.now() - circleHoldStart;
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
    heartbeatTick(); // proves THIS loop alive to main's hang watchdog (renderer/heartbeat.js) — parked too
    if (gameHoldsScreen()) {
        parkInput();
        if (document.hidden) requestAnimationFrame(pollGamepad);
        else setTimeout(pollGamepad, PARKED_POLL_MS);
        return;
    }
    if (inputParked) unparkInput();
    // Idle watching ALWAYS runs (except while a game holds the screen, above), regardless of the main nav/Settings/Games panel state
    // (like the volume buttons) - see renderer/home/idle.js checkIdle().
    const padsNow = getPads();
    const gpForIdle = aggregatePad(padsNow);
    if (gpForIdle) noteActivity(gpForIdle);
    // The pad in use (its last fresh input): the button labels follow its type (controller-labels.js), the navigation rumble goes to it
    // alone (feedback.js) — before any handler below gives feedback on this frame's press.
    const activePad = trackActivePad(padsNow);
    setRumblePad(activePad ? activePad.index : null);
    noteActivePadType(padType(activePad));
    if (checkIdle()) swallowWakePress();
    if (fatalOverlayVisible()) { pollNext(); return; } // the fatal overlay reads its own ✕ / ○ (renderer/errors.js)

    if (splashBlocksInput(gpForIdle)) {
        pollNext();
        return;
    }
    if (holdUntilReleased(padsNow)) {
        pollNext();
        return;
    }

    if (!isLaunching) {
        // PS combo: per-pad (NOT aggregated) detection, then masking of the chord buttons BEFORE the aggregate reaches the nav/panel logic —
        // see the "PS combo" section above. This branch runs from everywhere (main card view AND any open popup).
        const { fired: psCombosFired, heldIndices: psHeldIndices } = detectPsCombos(padsNow);
        for (const c of psCombosFired) handlePsCombo(c);
        // The left stick is folded into the D-pad HERE, once — every overlay / home handler below gets it as ▲▼◀▶. Nothing masked (no
        // PS held — almost every frame) → the idle watch's aggregate is the same pad: not built twice a frame.
        const masked = maskChordButtons(padsNow, psHeldIndices);
        const gp = foldLeftStick(masked === padsNow ? gpForIdle : aggregatePad(masked));
        if (gp) {
            // L1/R1 work in every mode (main nav or an open panel)
            handleVolumeButtons(gp);
        }
        if (gp) {
            // Open popup (keyboard/wizard/"What's new"/installer/Settings/source filter/Games panel/card menu/quick system menu) — only the
            // TOPMOST gets the button press (OVERLAY_STACK, renderer/overlay-stack.js).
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
                if (performance.now() - launchErrorAt < LOG_JUMP_MS) { setLaunchErrorAt(-Infinity); openSettingsView('log'); } else openSettings();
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
