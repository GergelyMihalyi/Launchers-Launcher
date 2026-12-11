// @ts-check
'use strict';

// The preferences whose value has a shape of its own — the main controller `{ mac, name, type }`, the TV-mode entry lists, the seen
// first-use tips, the per-game launch options — each validated field by field on its config key (re-exported by lib/prefs.js; a
// sidecar write, where any, is the calling IPC handler's).

const config = require('./config.js');
const { isMac } = require('../sidecars/main-controller.js'); // MAC validation (the sidecar write is in the IPC handler)
const { createPerGameMap } = require('./per-game-map.js');

// --- Main controller (`mainController` config key) ---
// `{ mac, name, type }` = the BT controller that starts the launcher; `null` / missing key =
// "any controller". The `set-main-controller` handler also refreshes the sidecar file
// (lib/sidecars/main-controller.js) read by the guard of bin/launchers-launcher-bt-trigger.sh.

/** @returns {import('../types.js').MainController|null} */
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

/** @returns {import('../types.js').TvModePrefs} */
function getTvMode() {
    const raw = config.get('tvMode', null) || {};
    const out = /** @type {import('../types.js').TvModePrefs} */ ({});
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

function getGameLaunchOption(key) {
    return launchOptions.get(key) || '';
}

/** @returns {{ ok: boolean, text?: string, error?: string }} */
function setGameLaunchOption(key, text) {
    const { parseLaunchOptions } = require('../launch/launch-options.js');
    const parsed = parseLaunchOptions(text);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const res = launchOptions.set(key, parsed.text);
    return res.ok ? { ok: true, text: parsed.text } : { ok: false, error: res.error };
}

module.exports = {
    getMainController, setMainController, getTvMode, setTvMode, getSeenTips, setSeenTips, getGameLaunchOption, setGameLaunchOption,
};
