// The SIMPLE preference subviews — every one a single factory call (settings-toggle.js / settings-select.js) on a lib/prefs.js `PREFS`
// key, nothing else: the value is read / written over `getPref` / `setPref`, the confirming push + toast is handled by the factory
// (`PREF_VIEWS`). A subview with its own logic keeps its own file (screen-filter, idle-power, …). A NEW SIMPLE SETTING = a `SETTINGS_MENU`
// row + one call here (+ the `PREFS` row on the main side).

import { setCircleHoldMs } from '../gamepad.js';
import { setIdleTimeoutMinutes } from '../home/idle.js';
import { setVolumeStep } from '../overlays.js';
import { homeView } from '../state.js';
import { createPrefSelectSubview } from './settings-select.js';
import { createToggleSubview } from './settings-toggle.js';
import { SETTINGS_VIEWS } from './settings.js';

// --- On/off switches (`createToggleSubview`: a quick switch in the item list; with `warning` a subview) ---

// TV mode → "Start with controller": whether a recognized controller connection (bin/launchers-launcher-bt-trigger.sh) starts the launcher.
// It does NOT turn off the systemd units; the trigger skips the start based on the lib/sidecars/autostart.js sidecar (main writes it).
SETTINGS_VIEWS['controller-autostart'] = createToggleSubview({
    id: 'controller-autostart', pref: 'controllerAutostart', defaultOn: true,
});

// TV mode → "Always on top": the foreground guard (lib/window/foreground-guard.js) — on blur the launcher takes the focus back (not while
// a game is starting / running). OFF: a normal window. In-process, no sidecar.
SETTINGS_VIEWS['always-on-top'] = createToggleSubview({
    id: 'always-on-top', pref: 'alwaysOnTop', defaultOn: true,
});

// TV mode → "Start at login" (opt-in): main writes / removes an XDG autostart `.desktop` (lib/sidecars/xdg-autostart.js). INDEPENDENT of
// `controllerAutostart`.
SETTINGS_VIEWS['start-with-system'] = createToggleSubview({
    id: 'start-with-system', pref: 'startWithSystem', defaultOn: false,
});

// Games → "Cover download": the network download of missing covers (RetroArch/Ryujinx/PCSX2/Dolphin/DuckStation; the Cemu/RPCS3/PPSSPP/
// melonDS covers are made locally) + the online game metadata. OFF: the `ensure*Covers` wrappers do not even try; downloaded ones stay.
SETTINGS_VIEWS['cover-download'] = createToggleSubview({
    id: 'cover-download', pref: 'coverDownload', defaultOn: true,
});

// TV mode → "Do not disturb while playing": mutes desktop notifications during a game / launcher launch (lib/launch/do-not-disturb.js).
// Takes effect at the NEXT launch (turning it off also stops a live inhibit — main side).
SETTINGS_VIEWS['do-not-disturb'] = createToggleSubview({
    id: 'do-not-disturb', pref: 'doNotDisturb', defaultOn: true,
});

// Controllers → "Force close with PS + Select": holding PS + Select for 2 s force closes the app launched from the launcher (main-side:
// lib/evdev/evdev-pads.js → lib/launch/force-close.js; not for Steam). `warning`: changed in its subview, under the "unsaved progress may be lost"
// note (user decision 2026-12-06).
SETTINGS_VIEWS['force-close-combo'] = createToggleSubview({
    id: 'force-close-combo', pref: 'forceCloseCombo', defaultOn: true,
    warning: { hintKey: 'sv.forceCloseComboHint', onLabelKey: 'sv.forceCloseComboOn', offLabelKey: 'sv.forceCloseComboOff' },
});

// Controllers → "Turn off controllers when the launcher closes": every user quit (○ held, PS + ○, the system menu) first disconnects the
// BT controllers (main-side: lib/bluetooth/quit-disconnect.js reads the pref at the quit — no renderer-side effect).
SETTINGS_VIEWS['disconnect-on-exit'] = createToggleSubview({
    id: 'disconnect-on-exit', pref: 'disconnectOnExit', defaultOn: true,
});

// Appearance → "Game strip at the bottom": the home screen's game strips (Games, Favorites, the collections) at the bottom with only the
// art above them, □ = the game's own page (renderer/sidebar/ reads `gameStripBottom`; the home is redrawn through `homeView`).
export let gameStripBottom = false;
SETTINGS_VIEWS['game-strip-bottom'] = createToggleSubview({
    id: 'game-strip-bottom', pref: 'gameStripBottom', defaultOn: false,
    apply: (on) => { if (on !== gameStripBottom) { gameStripBottom = on; homeView.render(); } },
});

// --- Numeric pickers (`createPrefSelectSubview`) ---

// Sound → "Volume step": how much L1/R1 changes the volume per press (the effect is renderer-side: overlays.js `volumeStep`).
SETTINGS_VIEWS['volume-step'] = createPrefSelectSubview({
    id: 'volume-step', pref: 'volumeStep', subheadKey: 'sv.volumeStepHint', defaultValue: 5,
    rows: [{ id: 2, labelKey: 'sv.pct2' }, { id: 5, labelKey: 'sv.pct5' }, { id: 10, labelKey: 'sv.pct10' }],
    apply: (v) => { setVolumeStep(v); },
});

// Sound → "Volume cap": L1/R1 raise the volume at most this far — applied by main's `change-volume` handler (lib/output/audio-parse.js
// `stepVolume`); it does NOT limit the TV's own remote / the CEC volume.
SETTINGS_VIEWS['volume-max'] = createPrefSelectSubview({
    id: 'volume-max', pref: 'volumeMax', subheadKey: 'sv.volumeMaxHint', defaultValue: 100,
    rows: [{ id: 100, labelKey: 'sv.volumeMaxNone' }, { id: 85, labelKey: 'sv.pct85' }, { id: 70, labelKey: 'sv.pct70' }, { id: 50, labelKey: 'sv.pct50' }],
});

// TV mode → "TV-mode exit time": how long ○ must be held on the home screen to exit TV mode. Deliberately no "Off": this is the only
// controller exit path (gamepad.js `circleHoldMs`).
SETTINGS_VIEWS['tv-exit-hold'] = createPrefSelectSubview({
    id: 'tv-exit-hold', pref: 'tvExitHold', subheadKey: 'sv.tvExitHoldHint', defaultValue: 5,
    rows: [{ id: 3, labelKey: 'sv.sec3' }, { id: 5, labelKey: 'sv.sec5' }, { id: 8, labelKey: 'sv.sec8' }, { id: 10, labelKey: 'sv.sec10' }],
    apply: (v) => { setCircleHoldMs(v * 1000); },
});

// Power and network → "Screensaver": after how much controller inactivity the bouncing-icon screensaver (home/idle.js) appears.
SETTINGS_VIEWS['idle-timeout'] = createPrefSelectSubview({
    id: 'idle-timeout', pref: 'idleTimeout', subheadKey: 'sv.idleTimeoutHint', defaultValue: 3,
    rows: [
        { id: 0, labelKey: 'sv.optOff' }, { id: 3, labelKey: 'sv.idle3' }, { id: 5, labelKey: 'sv.idle5' },
        { id: 10, labelKey: 'sv.idle10' }, { id: 30, labelKey: 'sv.idle30' },
    ],
    apply: (v) => setIdleTimeoutMinutes(v),
});

// Games → "Playtime reminder": when today's playtime launched from the launcher reaches the hours, a warning toast on return from the game
// (does NOT block; main supplies today's total in the `app-closed` payload — renderer/ipc/launch-pushes.js `playtimeReminderText`).
export let playtimeReminderHours = 0; // 0 = off
SETTINGS_VIEWS['playtime-reminder'] = createPrefSelectSubview({
    id: 'playtime-reminder', pref: 'playtimeReminder', subheadKey: 'sv.playtimeReminderHint', defaultValue: 0,
    rows: [
        { id: 0, labelKey: 'sv.optOff' }, { id: 1, labelKey: 'sv.hours1' }, { id: 2, labelKey: 'sv.hours2' },
        { id: 3, labelKey: 'sv.hours3' }, { id: 4, labelKey: 'sv.hours4' },
    ],
    apply: (v) => { playtimeReminderHours = v; },
});
