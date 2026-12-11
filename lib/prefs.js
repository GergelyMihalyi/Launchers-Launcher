// @ts-check
'use strict';

// The machine-specific preferences, as rows on top of `lib/config/config.js` (feedback, language, UI scale, colour scheme, the switches,
// the numeric pickers) + the `PREFS` table the renderer reaches them by + the named getters / setters of the main-side callers. Built
// from the three factories of lib/config/pref-factories.js; the shaped ones (main controller, TV mode, seen tips, launch options) are
// lib/config/structured-prefs.js's (several re-exported by name for main-side callers), the Games panel view choices
// lib/games/games-prefs.js's (reached through `PREFS` only). Most of them only have a renderer-side EFFECT — main just stores/reads
// (sidecar writes, where any, live in the calling IPC handler).

const config = require('./config/config.js');
const { createProtonStore } = require('./proton/proton-store.js');
const { boolPref, enumPref, boolFlagsPref } = require('./config/pref-factories.js');
const { OUTLIVES_GAME_IDS } = require('../shared/launcher-registry.js');
const {
    getMainController, setMainController, getTvMode, setTvMode, getSeenTips, setSeenTips, getGameLaunchOption, setGameLaunchOption,
} = require('./config/structured-prefs.js');

// --- Feedback (`feedback` config key) ---
// `sound`/`rumble`/`motion` default ON, `contrast` default OFF. A new switch = 1 row here + 1 row in
// the renderer `FEEDBACK_ROWS`. Only `boolean` values are accepted (wrong type → default), field-level merge.
// `slowRepeat` / `screenReader`: slow repeat for a held direction; screen-reader support (announcing the
// focused element + Chromium's accessibility tree) — both OFF by default.
const FEEDBACK_DEFAULTS = { sound: true, rumble: true, motion: true, contrast: false, slowRepeat: false, screenReader: false };
/** @type {{ get: () => import('./types.js').FeedbackPrefs, set: (p: any) => any }} */
const feedbackPref = /** @type {any} */ (boolFlagsPref('feedback', FEEDBACK_DEFAULTS));

// --- Language (`language` config key) ---
// Main ONLY stores it — the effect is renderer-side (`renderer/i18n/i18n.js` `setActiveLanguage`);
// switched in Settings → Appearance → Language or the setup wizard (`set-language` IPC).

const LANGUAGES = ['hu', 'en'];
const DEFAULT_LANGUAGE = 'hu';
const languagePref = enumPref('language', LANGUAGES, DEFAULT_LANGUAGE);

// --- UI scale (`uiScale` config key) ---
// Manual UI zoom for the `rem`-based surface (Settings / Games panel, bottom bar, overlays, tips,
// toast) — `<html data-ui-scale>` + the `--ui-scale` multiplier of `styles/*.css` in the `html`
// `font-size`. Main ONLY stores it — the effect is renderer-side (`applyUiScale`).

const UI_SCALES = ['small', 'normal', 'large'];
const DEFAULT_UI_SCALE = 'normal';
const uiScalePref = enumPref('uiScale', UI_SCALES, DEFAULT_UI_SCALE);

// --- Colour scheme (`colorScheme` config key) ---
// The palette of the whole surface — `<html data-color-scheme>` re-sets the CSS tokens (styles/sidebar/06-sidebar-color-schemes.css; `mint` =
// the base tokens). Main ONLY stores it — the effect is renderer-side (renderer/settings/interface/settings-color-scheme.js `applyColorScheme`).
const COLOR_SCHEMES = ['mint', 'ocean', 'amber', 'oled', 'light'];
const DEFAULT_COLOR_SCHEME = 'mint';
const colorSchemePref = enumPref('colorScheme', COLOR_SCHEMES, DEFAULT_COLOR_SCHEME);

// --- On-screen keyboard layout (`keyboardLayout` config key) ---
// `abc` (alphabetical — the default, the only one before the choice) / `qwerty` / `qwertz` (the Hungarian typewriter order). Chosen in the
// setup wizard's Keyboard step or Settings → Appearance → Keyboard layout. Main ONLY stores it — renderer/keyboard/keyboard-grid.js `KB_LAYOUTS`.
const KEYBOARD_LAYOUTS = ['abc', 'qwerty', 'qwertz'];
const keyboardLayoutPref = enumPref('keyboardLayout', KEYBOARD_LAYOUTS, 'abc');

// --- Game strips at the bottom (`gameStripBottom` config key) ---
// `true` = the home screen's game strips sit at the bottom with only the art above them, □ opens the game's own page (renderer/sidebar/
// sidebar-game-page.js); `false` (default) = the strip on top with the details under it. Main ONLY stores it — renderer-side effect.
const gameStripBottomPref = boolPref('gameStripBottom', false);

// --- Setup wizard state (`setupDone` config key) ---
// `true` = the first-start setup wizard has run. Missing/false → the renderer brings it up at startup
// (renderer/setup-wizard/setup-wizard.js). It can also be started from Settings → System → "Setup wizard".
const setupDonePref = boolPref('setupDone', false);

// --- Auto-start on controller (`controllerAutostart` config key) ---
// `true` (default, also for a missing key) = a recognized controller connection may start the
// launcher. `false` = the bt-trigger guard skips the start — the launcher can still be started from
// the icon / by hand. The `set-controller-autostart` handler also refreshes the `lib/sidecars/autostart.js`
// sidecar (read by bin/launchers-launcher-bt-trigger.sh). Does NOT affect the watcher/bt-trigger systemd units.
const controllerAutostartPref = boolPref('controllerAutostart', true);

// --- "Always on top" (`alwaysOnTop` config key) ---
// `true` (default, also for a missing key) = the foreground guard (lib/window/foreground-guard.js) is
// active — the launcher takes the focus back on blur, except while a game is starting/running.
// `false` = the guard is a no-op — the launcher behaves like a normal window and does not reclaim focus.
// Pure in-process state, no sidecar (no external consumer).
const alwaysOnTopPref = boolPref('alwaysOnTop', true);

// --- Start with the system (`startWithSystem` config key) ---
// `false` (default, also for a missing key) = the launcher window does NOT open by itself at login
// (only on a controller connection or from the icon). `true` = the `set-start-with-system` handler writes
// an XDG autostart `.desktop` entry into `~/.config/autostart/` (lib/sidecars/xdg-autostart.js) that
// starts the launcher with the graphical session. Independent of `controllerAutostart` — that one only
// enables/disables the controller BT-trigger start.
const startWithSystemPref = boolPref('startWithSystem', false);

// --- Automatic cover download (`coverDownload` config key) ---
// `true` (default, also for a missing key) = missing covers are downloaded automatically (see the
// `ensure*Covers` functions of `lib/launchers/*-library.js`). `false` = the cover downloaders of
// `lib/recent/recent-covers.js` and `lib/ipc/games-ipc.js` do not even try the network — covers ALREADY
// downloaded stay on disk (`ensure*` only downloads what is missing, never deletes).
const coverDownloadPref = boolPref('coverDownload', true);

// --- RetroArch: one entry per game (`retroOneVariant` config key) ---
// `true` (default) = the region / revision / beta variants of a title show as ONE entry in the Games panel (USA first; the others in its
// details' "Versions" row) — lib/games/retroarch-lists.js. `false` = every variant on its own (the copies of the same ROM are merged anyway).
// Toggled from the RetroArch launcher's card menu (renderer/home/card-menu.js).
const retroOneVariantPref = boolPref('retroOneVariant', true);

// --- Keep a launcher open after the game (`launcherStayOpen` config key) ---
// `{ <launcher id>: boolean }` for the launchers games are played THROUGH that may stay running after the game (the registry's
// `outlivesGame` — RecompLauncher); `false` (default) = closed after the game (lib/launch/launcher-after-game.js). Toggled in the
// launcher's card menu (renderer/home/card-menu-stay-open.js); a field-level merge, like `feedback`.
const launcherStayOpenPref = boolFlagsPref('launcherStayOpen', Object.fromEntries(OUTLIVES_GAME_IDS.map((id) => [id, false])));

// --- Numeric pickers ---
// All `enumPref` (whitelist, unknown → default); the default is the value hard-coded before the switch
// existed. The effect is renderer-side (screensaver / L1/R1 step / ○ hold), except `volumeMax`, applied by
// main's `change-volume` handler (lib/ipc/output-ipc.js).
// TV-mode exit has NO "Off" value: the ○ hold is the only controller exit path.
const IDLE_TIMEOUTS = [0, 3, 5, 10, 30]; // minutes, 0 = screensaver off
const VOLUME_STEPS = [2, 5, 10]; // %
const VOLUME_MAXES = [100, 85, 70, 50]; // %, 100 = no cap
const TV_EXIT_HOLDS = [3, 5, 8, 10]; // seconds
const idleTimeoutPref = enumPref('idleTimeout', IDLE_TIMEOUTS, 3);
const volumeStepPref = enumPref('volumeStep', VOLUME_STEPS, 5);
const volumeMaxPref = enumPref('volumeMax', VOLUME_MAXES, 100);
const tvExitHoldPref = enumPref('tvExitHold', TV_EXIT_HOLDS, 5);

// --- Brightness + night mode ---
// Software filter layer above the launcher window (renderer/settings/interface/settings-screen-filter.js) —
// main ONLY stores. `screenDim` = dimming % (0 = full brightness), `nightMode` = warm filter strength
// (0 = off, 1 = mild, 2 = strong). DDC/CI (`ddcutil`) is deliberately not used.
const SCREEN_DIMS = [0, 20, 40, 60]; // % dimming
const NIGHT_MODES = [0, 1, 2]; // off / mild / strong
const screenDimPref = enumPref('screenDim', SCREEN_DIMS, 0);
const nightModePref = enumPref('nightMode', NIGHT_MODES, 0);

// --- Idle auto-suspend + controller disconnect ---
// minutes, 0 = off. Idleness is measured by the renderer (renderer/home/idle-power.js, only while the
// launcher is focused); main executes via the existing `system-action` / `disconnect-idle-controllers`
// paths. Both OFF by default.
const AUTO_SUSPENDS = [0, 30, 60, 120];
const IDLE_DISCONNECTS = [0, 10, 20, 30];
const autoSuspendPref = enumPref('autoSuspend', AUTO_SUSPENDS, 0);
// Playtime reminder: after this many hours of play today, it notifies on return (does not block); 0 = off.
const PLAYTIME_REMINDERS = [0, 1, 2, 3, 4];
const playtimeReminderPref = enumPref('playtimeReminder', PLAYTIME_REMINDERS, 0);
const idleDisconnectPref = enumPref('idleDisconnect', IDLE_DISCONNECTS, 0);

// --- Do-not-disturb while playing (`doNotDisturb` config key) ---
// `true` (default) = `lib/launch/do-not-disturb.js` silences desktop notifications during the launch
// sequence; `false` = no inhibit is started.
const doNotDisturbPref = boolPref('doNotDisturb', true);
// Background update of the added launchers/emulators (lib/update/app-updates.js); `false` = only the Settings button updates.
const appAutoUpdatePref = boolPref('appAutoUpdate', true);

// --- Force close with the controller (`forceCloseCombo` config key) ---
// `true` (default) = holding PS + Select for 2 s force closes the app launched from the launcher (lib/evdev/evdev-pads.js →
// lib/launch/launch-controller.js `forceCloseSession()`); `false` = the combo does nothing, and the evdev watcher stops while
// the launcher is hidden (as before the feature).
const forceCloseComboPref = boolPref('forceCloseCombo', true);

// --- Controllers off when the launcher quits (`disconnectOnExit` config key) ---
// `true` (default) = every user quit (○ held, PS + ○, the system menu's Quit) first disconnects the connected BT controllers
// (lib/bluetooth/quit-disconnect.js); `false` = they stay connected. Main reads it at the quit — no renderer-side effect.
const disconnectOnExitPref = boolPref('disconnectOnExit', true);

// --- Games panel view choices (lib/games/games-prefs.js — source filter, grid/list, sort order, hidden games) ---
const {
    getGamesHiddenSources, setGamesHiddenSources, getGamesViewMode, setGamesViewMode,
    getGamesSortMode, setGamesSortMode, getHiddenGames, setHiddenGames,
} = require('./games/games-prefs.js');

// --- The renderer-facing preference table ---
// Every key here is reachable from the renderer over the ONE generic channel triple `get-pref` / `set-pref` / `pref-changed`
// (lib/ipc/prefs-ipc.js; the preload's `getPref(key)` / `setPref(key, value)` / `onPrefChanged(cb)`). `set(value)` validates and returns the
// stored value. A NEW SIMPLE PREFERENCE = a `boolPref`/`enumPref` row above + 1 row here (+ the key in the preload's `PrefKey` union,
// `test/contracts/pref-keys.test.js` checks the two match); a side effect (sidecar write …) goes into `PREF_SIDE_EFFECTS` of prefs-ipc.js.
// Multi-field / list-bearing preferences with their own handlers stay outside (`tvMode`, `display`, …).
/** @type {Record<string, { get: () => any, set: (value: any) => any }>} */
const PREFS = {
    feedback: feedbackPref,
    language: languagePref,
    uiScale: uiScalePref,
    colorScheme: colorSchemePref,
    keyboardLayout: keyboardLayoutPref,
    gameStripBottom: gameStripBottomPref,
    mainController: { get: getMainController, set: setMainController },
    controllerAutostart: controllerAutostartPref,
    alwaysOnTop: alwaysOnTopPref,
    startWithSystem: startWithSystemPref,
    coverDownload: coverDownloadPref,
    retroOneVariant: retroOneVariantPref,
    launcherStayOpen: launcherStayOpenPref,
    doNotDisturb: doNotDisturbPref,
    appAutoUpdate: appAutoUpdatePref,
    forceCloseCombo: forceCloseComboPref,
    disconnectOnExit: disconnectOnExitPref,
    idleTimeout: idleTimeoutPref,
    volumeStep: volumeStepPref,
    volumeMax: volumeMaxPref,
    tvExitHold: tvExitHoldPref,
    screenDim: screenDimPref,
    nightMode: nightModePref,
    autoSuspend: autoSuspendPref,
    playtimeReminder: playtimeReminderPref,
    idleDisconnect: idleDisconnectPref,
    gamesHiddenSources: { get: getGamesHiddenSources, set: setGamesHiddenSources },
    // `{ id, mode }` — one source's view / sort mode (the whole map comes back)
    gamesViewMode: { get: getGamesViewMode, set: (p) => setGamesViewMode(p && p.id, p && p.mode) },
    gamesSortMode: { get: getGamesSortMode, set: (p) => setGamesSortMode(p && p.id, p && p.mode) },
    // the WHOLE list is replaced (empty seen-tips list = "Show tips again")
    seenTips: { get: getSeenTips, set: setSeenTips },
    hiddenGames: { get: getHiddenGames, set: setHiddenGames },
    // the global defaults of the Proton switches (lib/proton/proton-store.js) — a field-level merge, like `feedback`
    protonDefaults: (({ defaults, setDefaults }) => ({ get: defaults, set: setDefaults }))(createProtonStore(config)),
};

module.exports = {
    PREFS,
    getGameLaunchOption, setGameLaunchOption,
    getFeedback: feedbackPref.get,
    getMainController, setMainController,
    getTvMode, setTvMode,
    getSetupDone: setupDonePref.get, setSetupDone: setupDonePref.set,
    getLanguage: languagePref.get, setLanguage: languagePref.set,
    getControllerAutostart: controllerAutostartPref.get,
    getAlwaysOnTop: alwaysOnTopPref.get,
    getStartWithSystem: startWithSystemPref.get,
    getCoverDownload: coverDownloadPref.get,
    getRetroOneVariant: retroOneVariantPref.get,
    getLauncherStayOpen: launcherStayOpenPref.get,
    getVolumeMax: volumeMaxPref.get,
    getDoNotDisturb: doNotDisturbPref.get,
    getAppAutoUpdate: appAutoUpdatePref.get,
    getForceCloseCombo: forceCloseComboPref.get,
    getDisconnectOnExit: disconnectOnExitPref.get,
    TV_EXIT_HOLDS,
    COLOR_SCHEMES, DEFAULT_COLOR_SCHEME,
};
