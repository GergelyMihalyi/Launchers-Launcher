// The renderer side of a launch: starting one (a launcher, a recent game, back to the running game), ending it (`endLaunching`), and the
// two ways out of a launch that never takes the screen — the watchdog and the held-○ cancel on the loading screen. The input loop that
// feeds the cancel is renderer/gamepad.js; the main-side state machine lib/launch/launch-controller.js. Background:
// docs/dev/launching.md#the-launch-state-machine

import { BTN } from './controller/controller-edge.js';
import { feedback } from './feedback.js';
import { startGameLaunch } from './games-panel/games-panel-launch.js';
import { tr } from './i18n/i18n.js';
import { hideLoading, loadingReturning, setLoadingCancelProgress, showLoading } from './overlays.js';
import { activeSessionInfo, gameHoldsScreen, homeView, isLaunching, launchers, setIsLaunching } from './state.js';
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

// The Games strip's "back to it" tile: brings the running game's window forward (main activates it, the launcher steps behind it). No
// window: on GNOME the launcher hid anyway (`hidden`), on KDE it stays — the game has no window to go back to.
export function resumeRunningGame() {
    feedback('launch');
    window.launcher.resumeActiveSession().then((res) => {
        if (res && res.ok && !res.activated) showStatus(tr(res.hidden ? 'toast.resumeNoWindow' : 'toast.resumeNoGameWindow'));
    }).catch(ignoreError);
}

// Launching a "recently played" / favorite entry (the sidebar's game strips). Builds on the shared `startGameLaunch()`
// (games-panel.js): `params`/`kind` come from the `recentGames` entry (steam/retroarch: derived by main from the launcher's OWN "recently
// played" data; heroic: stored).
export function launchRecentGame(entry) {
    if (!entry) return;
    startGameLaunch({ kind: entry.kind, params: entry.params, name: entry.name, cover: entry.cover });
}

// Launch watchdog: if the launched app does not take over the screen AND neither `app-closed` nor `app-error` arrives (the `child` died
// without firing either event, or main's `bringToFront` timer got lost), `isLaunching` would stay `true` forever -> the start of
// `pollGamepad()` blocks and the UI freezes. This releases it.
let launchWatchdog = null;
export const LAUNCH_WATCHDOG_MS = 45000;
// The launcher got the focus back while the game still runs and the loading screen already says "returning": a client closed to the
// tray (Steam, Heroic) or a game whose process outlives its window. No `app-closed` comes then — the watchdog checks again after this
// grace (not after up to 45 s); still in front → the home screen with the "back to it" tile. A game that only recreated its window
// takes the focus back meanwhile. Before releasing, ONE attempt puts the game back in front (`reclaimGameOrRelease`): a game whose new
// window opened below the focused, fullscreen launcher (focus-stealing prevention) is not lost behind the home screen.
export const REFOCUS_RELEASE_MS = 3000;
let reclaimTried = false; // one attempt per return to the front: an "activated" that left the launcher focused must not loop

function clearLaunchWatchdog() {
    if (launchWatchdog) { clearTimeout(launchWatchdog); launchWatchdog = null; }
}

export function armLaunchWatchdog(ms = LAUNCH_WATCHDOG_MS) {
    clearLaunchWatchdog();
    launchWatchdog = setTimeout(() => {
        launchWatchdog = null;
        if (!isLaunching) return;
        // The app has the screen (the launcher is behind it or hidden) → keep waiting (the return is handled by app-closed / bringToFront).
        if (gameHoldsScreen()) { reclaimTried = false; armLaunchWatchdog(); return; }
        if (activeSessionInfo && loadingReturning && !reclaimTried) { reclaimTried = true; reclaimGameOrRelease(); return; }
        releaseStuckLaunch();
    }, ms);
}

function releaseStuckLaunch() {
    setIsLaunching(false);
    reclaimTried = false;
    hideLoading();
    // The game is alive (the launcher only came back in front of it): not a "failed launch" — the Games strip's "back to it" tile takes you back.
    if (activeSessionInfo) { homeView.onSessionChanged(); return; }
    showStatus(tr('toast.launchFailed'), true);
}

// The launcher is in front of a running game's "returning" screen: main tries the GAME's own window by its exact name (`strict` — never
// a client's other window, never hides). Activated → the check comes back after the grace (the game should hold the screen by then);
// no window (closed to the tray, a game tearing down) → the home screen.
function reclaimGameOrRelease() {
    window.launcher.resumeActiveSession({ strict: true }).then((res) => {
        if (!isLaunching) return; // app-closed / the launcher brought forward meanwhile
        if (res && res.activated) armLaunchWatchdog(REFOCUS_RELEASE_MS);
        else releaseStuckLaunch();
    }).catch(() => { if (isLaunching) releaseStuckLaunch(); });
}

// The window `focus` handler (renderer/main.js): see `REFOCUS_RELEASE_MS`.
export function onLauncherRefocus() {
    if (isLaunching && loadingReturning && activeSessionInfo) armLaunchWatchdog(REFOCUS_RELEASE_MS);
}

export function endLaunching() {
    setIsLaunching(false);
    clearLaunchWatchdog();
    reclaimTried = false;
}

// Cancelling a launch on the loading screen: while the launcher is still visible (`isLaunching`), holding ○
// for `LAUNCH_CANCEL_HOLD_MS` cancels the launch — main stops its own spawned process (if still alive) and the launcher comes back.
// Own hold state; the main nav branch does not run meanwhile.
const LAUNCH_CANCEL_HOLD_MS = 1000;
let launchCancelHoldStart = null;

// Zeroes the cancel hold — the input parks behind the game (renderer/gamepad.js).
export function resetLaunchCancelHold() {
    launchCancelHoldStart = null;
    setLoadingCancelProgress(0);
}

export function handleLaunchCancelInput(gp) {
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
        // `spawned: false`: cancelled before its spawn — nothing was started, nothing can still be running
        if (res && res.killed === false && res.spawned !== false) showStatus(tr('toast.launchCancelledLeft'));
    }).catch(ignoreError);
}
