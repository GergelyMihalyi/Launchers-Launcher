// @ts-check
'use strict';

// Validated get/set of machine-specific preferences on top of `lib/config/config.js` (feedback,
// language, UI scale, main controller, TV mode, switches, Games panel view). Most of them
// only have a renderer-side EFFECT — main just stores/reads (sidecar writes, where any, live in the
// calling IPC handler).

const config = require('./config/config.js');
const { isMac } = require('./sidecars/main-controller.js'); // MAC validation (the sidecar write is in the IPC handler)
const { createProtonStore } = require('./proton/proton-store.js');
const { createPerGameMap } = require('./config/per-game-map.js');
// --- Pref factories ---
// Most preferences follow one of 3 patterns; the factories return `{ get, set }`, and the named
// `getX`/`setX` exports at the bottom of the module point to them. A new simple switch = 1 row.

// Bool switch. `def: true` → only an explicit `false` turns it off (missing key = on);
// `def: false` → only an explicit `true` turns it on.
function boolPref(key, def) {
    const norm = (v) => (def ? v !== false : v === true);
    return {
        get: () => norm(config.get(key, def)),
        set: (v) => { const next = norm(v); config.set(key, next); return next; },
    };
}

// Whitelisted value (string or number — strict equality); unknown → the default.
function enumPref(key, values, def) {
    const norm = (v) => (values.includes(v) ? v : def);
    return {
        get: () => norm(config.get(key, null)),
        set: (v) => { const next = norm(v); config.set(key, next); return next; },
    };
}

// Object of bool fields with per-field defaults: only `boolean` values are accepted (wrong type
// → the default / current value stays), set is a field-level merge.
function boolFlagsPref(key, defaults) {
    function get() {
        const parsed = config.get(key, null) || {};
        const out = {};
        for (const [k, def] of Object.entries(defaults)) {
            out[k] = typeof parsed[k] === 'boolean' ? parsed[k] : def;
        }
        return out;
    }
    function set(partial) {
        const cur = get();
        const p = partial || {};
        const next = {};
        for (const k of Object.keys(defaults)) {
            next[k] = typeof p[k] === 'boolean' ? p[k] : cur[k];
        }
        config.set(key, next);
        return next;
    }
    return { get, set };
}

// --- Feedback (`feedback` config key) ---
// `sound`/`rumble`/`motion` default ON, `contrast` default OFF. A new switch = 1 row here + 1 row in
// the renderer `FEEDBACK_ROWS`. Only `boolean` values are accepted (wrong type → default), field-level merge.
// `slowRepeat` / `screenReader`: slow repeat for a held direction; screen-reader support (announcing the
// focused element + Chromium's accessibility tree) — both OFF by default.
const FEEDBACK_DEFAULTS = { sound: true, rumble: true, motion: true, contrast: false, slowRepeat: false, screenReader: false };
/** @type {{ get: () => import('./types.js').FeedbackPrefs, set: (p: any) => any }} */
const feedbackPref = /** @type {any} */ (boolFlagsPref('feedback', FEEDBACK_DEFAULTS));

// --- Main controller (`mainController` config key) ---
// `{ mac, name, type }` = the BT controller that starts the launcher; `null` / missing key =
// "any controller". The `set-main-controller` handler also refreshes the sidecar file
// (lib/sidecars/main-controller.js) read by the guard of bin/launchers-launcher-bt-trigger.sh.

/** @returns {import('./types.js').MainController|null} */
function getMainController() {
    const raw = config.get('mainController', null);
    if (!raw || typeof raw !== 'object' || !isMac(raw.mac)) return null;
    return {
        mac: raw.mac.trim().toUpperCase(),
        name: typeof raw.name === 'string' ? raw.name : '',
        type: typeof raw.type === 'string' ? raw.type : 'generic',
    };
}

function setMainController(entry) {
    if (!entry || !isMac(entry.mac)) {
        config.set('mainController', null);
        return null;
    }
    const next = {
        mac: entry.mac.trim().toUpperCase(),
        name: typeof entry.name === 'string' ? entry.name : '',
        type: typeof entry.type === 'string' ? entry.type : 'generic',
    };
    config.set('mainController', next);
    return next;
}

// --- Entering TV mode (`tvMode` config key) ---
// Programs to close + pre-commands when entering TV mode. Mirrored at startup (+ by the `set-tv-mode`
// handler, lib/ipc/tv-mode-ipc.js) into the lib/sidecars/tv-mode-enter.js sidecar read by
// bin/tv-mode-enter.sh. MACHINE-SPECIFIC — empty by default (then `tv-mode-enter.sh` only starts the launcher).

const TV_MODE_KEYS = ['closeFlatpak', 'closeNative', 'preCommands'];

/** @returns {import('./types.js').TvModePrefs} */
function getTvMode() {
    const raw = config.get('tvMode', null) || {};
    const out = /** @type {import('./types.js').TvModePrefs} */ ({});
    for (const key of TV_MODE_KEYS) {
        out[key] = Array.isArray(raw[key]) ? raw[key] : [];
    }
    return out;
}

function setTvMode(partial) {
    const cur = getTvMode();
    const p = partial || {};
    const next = {};
    for (const key of TV_MODE_KEYS) {
        next[key] = Array.isArray(p[key]) ? p[key] : cur[key];
    }
    config.set('tvMode', next);
    return next;
}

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
// the base tokens). Main ONLY stores it — the effect is renderer-side (renderer/settings/settings-color-scheme.js `applyColorScheme`).
const COLOR_SCHEMES = ['mint', 'ocean', 'amber', 'oled', 'light'];
const DEFAULT_COLOR_SCHEME = 'mint';
const colorSchemePref = enumPref('colorScheme', COLOR_SCHEMES, DEFAULT_COLOR_SCHEME);

// --- On-screen keyboard layout (`keyboardLayout` config key) ---
// `abc` (alphabetical — the default, the only one before the choice) / `qwerty` / `qwertz` (the Hungarian typewriter order). Chosen in the
// setup wizard's Keyboard step or Settings → Appearance → Keyboard layout. Main ONLY stores it — renderer/keyboard.js `KB_LAYOUTS`.
const KEYBOARD_LAYOUTS = ['abc', 'qwerty', 'qwertz'];
const keyboardLayoutPref = enumPref('keyboardLayout', KEYBOARD_LAYOUTS, 'abc');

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
// `true` (default, also for a missing key) = the foreground guard (lib/launch/foreground-guard.js) is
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
// Software filter layer above the launcher window (renderer/settings/settings-screen-filter.js) —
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
// `true` (default) = holding PS + Select for 2 s force closes the app launched from the launcher (lib/evdev-pads.js →
// lib/launch/launch-controller.js `forceCloseSession()`); `false` = the combo does nothing, and the evdev watcher stops while
// the launcher is hidden (as before the feature).
const forceCloseComboPref = boolPref('forceCloseCombo', true);

// --- Games panel view choices (lib/games/games-prefs.js — source filter, grid/list, sort order, hidden games) ---
const {
    GAMES_SOURCE_IDS, GAMES_VIEW_MODES, GAMES_VIEW_MODE_IDS, GAMES_SORT_MODES,
    getGamesHiddenSources, setGamesHiddenSources, getGamesViewMode, setGamesViewMode, resolveGamesViewMode,
    getGamesSortMode, setGamesSortMode, getHiddenGames, setHiddenGames, cleanHiddenGames,
} = require('./games/games-prefs.js');

// --- First-use tips (`seenTips` config key) ---
// Ids of the tips already shown (the table lives in `renderer/home/tips.js`; here only short string ids,
// no duplicates, at most MAX_SEEN_TIPS — no mirrored list in main).
const MAX_SEEN_TIPS = 64;

function cleanSeenTips(list) {
    if (!Array.isArray(list)) return [];
    return [...new Set(list.filter((t) => typeof t === 'string' && t && t.length <= 40))].slice(0, MAX_SEEN_TIPS);
}

function getSeenTips() {
    return cleanSeenTips(config.get('seenTips', []));
}

function setSeenTips(list) {
    const next = cleanSeenTips(list);
    config.set('seenTips', next);
    return next;
}

// --- Per-game launch options (`gameLaunchOptions` config key; lib/launch/launch-options.js) ---
// `{ "<game-key>": "<text>" }` (lib/config/per-game-map.js); only parseable text is stored, empty text deletes the entry.
const launchOptions = createPerGameMap(config, 'gameLaunchOptions', {
    normalize: (v) => (typeof v === 'string' ? v : null), isDefault: (v) => !v,
});

function getGameLaunchOptions() {
    return launchOptions.all();
}

function getGameLaunchOption(key) {
    return launchOptions.get(key) || '';
}

/** @returns {{ ok: boolean, text?: string, error?: string }} */
function setGameLaunchOption(key, text) {
    const { parseLaunchOptions } = require('./launch/launch-options.js');
    const parsed = parseLaunchOptions(text);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const res = launchOptions.set(key, parsed.text);
    return res.ok ? { ok: true, text: parsed.text } : { ok: false, error: res.error };
}

// --- The renderer-facing preference table (A1, 2026-12-02) ---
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
    mainController: { get: getMainController, set: setMainController },
    controllerAutostart: controllerAutostartPref,
    alwaysOnTop: alwaysOnTopPref,
    startWithSystem: startWithSystemPref,
    coverDownload: coverDownloadPref,
    retroOneVariant: retroOneVariantPref,
    doNotDisturb: doNotDisturbPref,
    appAutoUpdate: appAutoUpdatePref,
    forceCloseCombo: forceCloseComboPref,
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
    getGameLaunchOption, getGameLaunchOptions, setGameLaunchOption,
    getSeenTips, setSeenTips,
    getHiddenGames, setHiddenGames, cleanHiddenGames,
    getGamesSortMode, setGamesSortMode, GAMES_SORT_MODES,
    getFeedback: feedbackPref.get, setFeedback: feedbackPref.set,
    getMainController, setMainController,
    getTvMode, setTvMode,
    getSetupDone: setupDonePref.get, setSetupDone: setupDonePref.set,
    getLanguage: languagePref.get, setLanguage: languagePref.set,
    getUiScale: uiScalePref.get, setUiScale: uiScalePref.set,
    getControllerAutostart: controllerAutostartPref.get, setControllerAutostart: controllerAutostartPref.set,
    getAlwaysOnTop: alwaysOnTopPref.get, setAlwaysOnTop: alwaysOnTopPref.set,
    getStartWithSystem: startWithSystemPref.get, setStartWithSystem: startWithSystemPref.set,
    getCoverDownload: coverDownloadPref.get, setCoverDownload: coverDownloadPref.set,
    getRetroOneVariant: retroOneVariantPref.get,
    getIdleTimeout: idleTimeoutPref.get, setIdleTimeout: idleTimeoutPref.set,
    getVolumeStep: volumeStepPref.get, setVolumeStep: volumeStepPref.set,
    getVolumeMax: volumeMaxPref.get, setVolumeMax: volumeMaxPref.set,
    getTvExitHold: tvExitHoldPref.get, setTvExitHold: tvExitHoldPref.set,
    getDoNotDisturb: doNotDisturbPref.get, setDoNotDisturb: doNotDisturbPref.set,
    getAppAutoUpdate: appAutoUpdatePref.get,
    getForceCloseCombo: forceCloseComboPref.get,
    getScreenDim: screenDimPref.get, setScreenDim: screenDimPref.set,
    getNightMode: nightModePref.get, setNightMode: nightModePref.set,
    getAutoSuspend: autoSuspendPref.get, setAutoSuspend: autoSuspendPref.set,
    getPlaytimeReminder: playtimeReminderPref.get, setPlaytimeReminder: playtimeReminderPref.set,
    getIdleDisconnect: idleDisconnectPref.get, setIdleDisconnect: idleDisconnectPref.set,
    TV_EXIT_HOLDS,
    getGamesHiddenSources, setGamesHiddenSources,
    getGamesViewMode, setGamesViewMode, resolveGamesViewMode,
    COLOR_SCHEMES, DEFAULT_COLOR_SCHEME,
    GAMES_SOURCE_IDS, GAMES_VIEW_MODES, GAMES_VIEW_MODE_IDS,
};
