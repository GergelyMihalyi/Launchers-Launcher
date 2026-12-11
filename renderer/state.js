// The renderer state SEVERAL files MUTATE, in one place, so "who writes this?" can be answered at a glance. Each is an exported `let` with
// its setter (an importer cannot assign an imported binding; it reads the live value). Background:
// docs/dev/renderer/overview.md#file-layout-and-modules
//
// | export              | what                                  | written by (besides the declaration)                     |
// | ------------------- | ------------------------------------- | -------------------------------------------------------- |
// | launchers           | the launcher list                     | ipc/home-pushes.js (onLaunchersChanged /                 |
// |                     |                                       | onRunningChanged), main.js                               |
// | activeSessionInfo   | the running game (BACK item)          | ipc/launch-pushes.js (`active-session` push), main.js    |
// | isLaunching         | is an app launch in progress (the     | launching.js (launchLauncher/watchdog/endLaunching),     |
// |                     | main branch of pollGamepad blocks)    | games-panel-launch.js (startGameLaunch)                  |
// | buttonStates        | edge-trigger state of the MAIN nav    | settings.js/games-panel.js/card-menu.js/quick-power.js   |
// |                     |                                       | on panel close (syncEdge)                                |
// | feedbackState       | mirror of the `feedback` config key   | ipc/pref-pushes.js (load + `pref-changed`),              |
// |                     |                                       | settings-feedback                                        |
// | tvCaps              | { cec } — is there TV control (CEC)   | main.js (get-tv-capabilities); settings-output-behavior  |
// | customSections      | the user-made sidebar sections        | ipc/home-pushes.js (initial load + the push)             |
//
// The HOME SCREEN (`homeView`): the sidebar layout (`renderer/sidebar/sidebar-home.js`). The shared files (ipc.js, gamepad.js, main.js,
// settings-*, games-panel, setup-wizard) reach it ONLY through this object — never a sidebar function directly —, so the home screen
// stays one replaceable unit (the earlier classic carousel lived behind the same seam; it is on the `classic-ui` git branch). Set ONCE by
// the home screen's own file. Contract (every method must exist; a no-op is fine):
//   init()             first render — the launcher list + language have arrived (renderer/main.js)
//   render()           full redraw (launcher list / language / controller type changed); a no-op before init()
//   refreshRunning()   `running-changed` push — `launchers` is already fresh
//   refreshContinue()  re-query + redraw the "Continue"/recently played content
//   onLaunchStart()    a game launch started (games-panel-launch.js startGameLaunch) — redraw what shows the session
//   onSessionChanged() the running game (`activeSessionInfo`) changed
//   onFavoritesChanged() a game was pinned / unpinned (`gamesPanelFavorites` is already the new list — games-panel-favorites.js)
//   refreshGameCounts() the launchers' game counts changed (RetroArch's "one entry per game" switch) — re-query them now
//   renderHints()      the page's button hint bar (language / controller type changed)
//   overlays           [{ isOpen(), handle(gp) }] — the home screen's OWN popups, dispatched by overlay-stack.js OVERLAY_STACK
//   handleInput(gp)    gamepad frame when no overlay is open (renderer/gamepad.js pollGamepad)
//   onBack()           a SHORT ○ on the home screen (a held ○ is the TV-mode exit, gamepad.js)
//   handleKey(e)       keyboard fallback when no overlay is open (renderer/main.js); true = consumed (else Esc quits)
//   applyStaticLabels() the page's own static texts (renderer/i18n/i18n-static-labels.js applyStaticLabels — start + language switch)
//   tipId              the first-use tip shown on the home screen (renderer/home/tips.js), or null
//
// Write-ONCE registries: `SETTINGS_VIEWS` of `settings.js` (every `settings-<id>.js` sets `SETTINGS_VIEWS['<id>'] = {...}` at its bottom),
// `setControllerTypeChangeHandler(fn)` of `controller-labels.js` (called by the `main.js` init). State written by a single file stays in
// that file (the sidebar's `sbState` — an ES module's, written by its siblings through the object —, `settingsView`, `gamesPanel*`, the `*ButtonStates` objects).


export let homeView = null;      // the home screen (see the contract above) — set once by sidebar-home.js
/** @param {typeof homeView} v */
export function setHomeView(v) { homeView = v; }
export let launchers = [];       // the added launchers, ordered (`get-launchers` / the `launchers-changed` push)
/** @param {typeof launchers} v */
export function setLaunchers(v) { launchers = v; }
export let activeSessionInfo = null; // the game launched from the launcher and still running { appId, name, cover } — the Games strip's "back to it" tile
/** @param {typeof activeSessionInfo} v */
export function setActiveSessionInfo(v) { activeSessionInfo = v; }
export let isLaunching = false;   // double-launch guard + guard of pollGamepad's main branch
/** @param {typeof isLaunching} v */
export function setIsLaunching(v) { isLaunching = v; }
// A game holds the screen: a launch / a launched app is on, and the launcher window is hidden or — stepped BEHIND the game
// (lib/launch/launch-window.js) — visible without the focus. `document.hidden` alone does not tell it any more: behind the game the window
// stays visible, and its Gamepad API still sees the game's presses. gamepad.js parks the pad input then, the background polls skip.
export function gameHoldsScreen() {
    return (isLaunching || activeSessionInfo !== null) && (document.hidden || !document.hasFocus());
}
export let launchSessionName = ''; // name of the last launched app/game (overlays.js showLoading) — for the summary toast on return
/** @param {typeof launchSessionName} v */
export function setLaunchSessionName(v) { launchSessionName = v; }
export let buttonStates = {};     // edge-trigger state of the home screen (controller/controller-edge.js `edge`)
/** @param {typeof buttonStates} v */
export function setButtonStates(v) { buttonStates = v; }
// Every `buttonStates` key the home screen watches — synced to the physical state on an overlay close / a return from a game, so a button
// still held then (the ○ that closed a panel, the ✕ of the game's exit dialog) is not a fresh press on the home screen.
export const HOME_EDGE_KEYS = ['cross', 'circle', 'square', 'triangle', 'left', 'right', 'up', 'down', 'l2', 'r2', 'ps', 'select', 'start'];
export let feedbackState = { sound: true, rumble: true, motion: true, contrast: false, slowRepeat: false, screenReader: false }; // renderer/feedback.js
/** @param {typeof feedbackState} v */
export function setFeedbackState(v) { feedbackState = v; }
export let tvCaps = { cec: false }; // fail-closed: only the get-tv-capabilities IPC answer turns them on (main.js)
/** @param {typeof tvCaps} v */
export function setTvCaps(v) { tvCaps = v; }
// Time of the last failed launch (renderer/ipc/launch-pushes.js `onAppError`; `performance.now()`, -Infinity = none) — for `LOG_JUMP_MS` after it, Select opens the Log subview directly
// instead of Settings.
export let launchErrorAt = -Infinity;
/** @param {typeof launchErrorAt} v */
export function setLaunchErrorAt(v) { launchErrorAt = v; }
export const LOG_JUMP_MS = 10000;
// The launcher categories (the sidebar layout's sections; lib/launcher-list/launcher-list.js BUILTIN_CATEGORIES) + the user-made sections
// `[{ id, name, icon }]` (`customSections` config key) — written by renderer/ipc/home-pushes.js (initial load +
// `custom-sections-changed`), read by the card menu's category page and the sidebar menu.
export const LAUNCHER_CATEGORIES = ['launcher', 'emulator', 'media'];
export let customSections = [];
/** @param {typeof customSections} v */
export function setCustomSections(v) { customSections = v; }
