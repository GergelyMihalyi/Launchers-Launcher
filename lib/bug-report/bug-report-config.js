// @ts-check
'use strict';

// Which part of `config.json` goes into a bug-report package — a whitelist table: `value` = the value (redacted later like every
// text), `count` = only its size (the game lists and per-game settings: game names are personal and rarely needed), a function = a
// reduced form. A key not in the table (a new key, a marker) is left out and only its NAME is listed under `omitted`. Pure.

const { PER_GAME_KEYS } = require('../config/per-game-map.js');

/** @typedef {'value' | 'count' | ((v: any) => any)} ReportMode */

/** @param {any} v */
const sizeOf = (v) => (Array.isArray(v) ? v.length : (v && typeof v === 'object' ? Object.keys(v).length : 1));

/** @type {Record<string, ReportMode>} */
const REPORT_KEYS = {
    // preferences
    language: 'value', uiScale: 'value', colorScheme: 'value', keyboardLayout: 'value', feedback: 'value', coverDownload: 'value', doNotDisturb: 'value', forceCloseCombo: 'value',
    appAutoUpdate: 'value', idleTimeout: 'value', volumeStep: 'value', volumeMax: 'value', tvExitHold: 'value', screenDim: 'value',
    nightMode: 'value', autoSuspend: 'value', idleDisconnect: 'value', disconnectOnExit: 'value', playtimeReminder: 'value', controllerAutostart: 'value',
    alwaysOnTop: 'value', startWithSystem: 'value', gamesViewMode: 'value', gamesSortMode: 'value', gamesHiddenSources: 'value',
    seenTips: 'value', mangohud: 'value', protonDefaults: 'value', frameGenPerformance: 'value', retroOneVariant: 'value', gameStripBottom: 'value',
    launcherStayOpen: 'value',
    // the launchers and where they look (paths become `~/…`)
    customLaunchers: 'value', launcherOrder: 'value', launcherAccents: 'value', launcherCategories: 'value', customSections: 'value',
    launcherPaths: 'value', customGameSources: 'value', melondsRomDirs: 'value', flatpakGrants: 'value', saveBackup: 'value',
    romRoot: 'value', biosDir: 'value', emuSeeds: 'value',
    // the machine: outputs, controller (its MAC becomes `<mac:…>`), TV mode — the shell commands only counted
    display: 'value', mainController: 'value',
    tvMode: (v) => ({ closeFlatpak: v.closeFlatpak, closeNative: v.closeNative, preCommands: sizeOf(v.preCommands || []) }),
    // state
    configVersion: 'value', setupDone: 'value', gpuFallback: 'value',
    pendingUpdateRollback: 'value', appUpdates: 'value', playtimeToday: 'value', gamesFirstSeenBase: 'value',
    // personal: only the number of entries
    usage: 'count', recentGames: 'count', favoriteGames: 'count', gameCollections: 'count', hiddenGames: 'count', gamesFirstSeen: 'count',
    btDeviceNames: 'count',
    // every per-game setting (lib/config/per-game-map.js)
    ...Object.fromEntries(PER_GAME_KEYS.map((r) => [r.key, /** @type {ReportMode} */ ('count')])),
};

/**
 * @param {Record<string, any>} all the whole config object
 * @returns {{ values: Record<string, any>, counts: Record<string, number>, omitted: string[] }}
 */
function reportConfig(all) {
    /** @type {Record<string, any>} */
    const values = {};
    /** @type {Record<string, number>} */
    const counts = {};
    const omitted = [];
    for (const [key, v] of Object.entries(all && typeof all === 'object' ? all : {})) {
        const mode = Object.prototype.hasOwnProperty.call(REPORT_KEYS, key) ? REPORT_KEYS[key] : null;
        if (mode === 'value') values[key] = v;
        else if (mode === 'count') counts[key] = sizeOf(v);
        else if (typeof mode === 'function' && v && typeof v === 'object') values[key] = mode(v);
        else omitted.push(key);
    }
    return { values, counts, omitted };
}

module.exports = { REPORT_KEYS, reportConfig };
