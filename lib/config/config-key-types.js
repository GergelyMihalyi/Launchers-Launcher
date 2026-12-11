// @ts-check
'use strict';

// The top-level schema of config.json: `KEY_TYPES` (every known key's type — a NEW CONFIG KEY = one row here + one in
// docs/dev/config-keys.md) and the pure type checks on it (`matchesKeyType`, `normalizeConfigObject`). No I/O.
// Background: docs/dev/infrastructure.md#config-store

// Top-level type of the known config keys. `normalizeConfig()` filters on these at startup (AFTER
// `recoverCorruptConfig`): a KNOWN key of the wrong type (e.g. `display` a string,
// `launcherOrder` an object — a hand-made mistake) is dropped and its reader falls back to its default.
// Every other key and EVERY unknown key (an old marker — `_migratedFrom`, `_launcherModelV2` —, future keys) stays untouched — this is
// only a top-level type filter; value-level validation (enum whitelists, does the sink exist,
// `language` ∈ {hu,en}) stays with the readers (`lib/prefs.js` etc.).
const KEY_TYPES = {
    display: 'object',
    launcherOrder: 'array',
    customLaunchers: 'array',
    launcherAccents: 'object', // { "<launcher id>": "#rrggbb" } accent color override
    launcherCategories: 'object', // { "<launcher id>": "launcher"|"emulator"|"media"|"section-…" } — only a choice differing from the catalog default
    customSections: 'array', // [{ id: "section-…", name, icon }] — user-made sidebar sections (lib/launcher-list/launcher-list.js)
    launcherPaths: 'object', // { "<catalog id>": "<absolute path of the executable>" } — manually set native launcher
    feedback: 'object',
    mainController: 'object-or-null', // null = "any controller" (valid)
    btDeviceNames: 'object', // { "<MAC>": "<name>" } — user-given names of paired BT controllers / headphones (lib/bluetooth/bt-device-names.js)
    tvMode: 'object',
    usage: 'object',
    recentGames: 'object',
    favoriteGames: 'array', // pinned games in the Games panel
    gameCollections: 'array', // [{ id: "collection-…", name, icon, games: [favorite-shaped entry] }] — the user's game lists (lib/games/game-collections.js)
    language: 'string',
    uiScale: 'string',
    colorScheme: 'string', // mint / ocean / amber / oled / light (lib/prefs.js COLOR_SCHEMES)
    keyboardLayout: 'string', // abc / qwerty / qwertz — the on-screen keyboard (lib/prefs.js KEYBOARD_LAYOUTS)
    gameStripBottom: 'boolean', // true = the home game strips at the bottom + □ = the game's page (renderer/sidebar/sidebar-game-page.js)
    pendingChangelog: 'string', // written by apply-update, cleared by the "What's new" panel
    gpuFallback: 'object-or-null', // { signature, status, at } — the GPU did not start on this machine → software rendering (lib/startup/gpu-fallback.js)
    pendingUpdateRollback: 'object-or-null', // { fromSha, appliedAt }, written by apply-update, cleared by a healthy start / the bootstrap.js rollback
    setupDone: 'boolean',
    controllerAutostart: 'boolean', // false = a controller connection does not start the launcher (lib/sidecars/autostart.js sidecar)
    alwaysOnTop: 'boolean', // false = the foreground guard (lib/window/foreground-guard.js) does not take the focus back
    startWithSystem: 'boolean', // true = XDG autostart entry that opens the launcher window at login (lib/sidecars/xdg-autostart.js)
    configVersion: 'number', // the schema version (lib/config/config-migrations.js)
    customGameSources: 'array', // custom ROM-folder sources for added launchers (lib/launchers/custom-roms-library.js)
    melondsRomDirs: 'array', // ROM folder list for the melonDS scan (Settings → Launchers → "melonDS ROM folders") — see lib/launchers/melonds-library.js
    coverDownload: 'boolean', // false = automatic network download of missing covers is off (already downloaded ones stay)
    retroOneVariant: 'boolean', // false = the RetroArch variants of a title (region / revision / beta) each show on their own (lib/games/retroarch-lists.js)
    launcherStayOpen: 'object', // { "<launcher id>": true } = that launcher is NOT closed after its game (lib/launch/launcher-after-game.js)
    gamesHiddenSources: 'array', // source ids excluded from the Games panel's ALL view (Square button -> filter popup)
    playtimeReminder: 'number', // playtime reminder: notifies on return after this many hours of play a day (0 = off)
    playtimeToday: 'object', // { date, ms } — today's playtime from sessions launched by the launcher
    gamesFirstSeen: 'object', // { "<game-key>": <ms> } — "first seen" (NEW badge, "recently added" sort; lib/recent/games-first-seen.js)
    gamesFirstSeenBase: 'number', // time of the first check (ms)
    gameLaunchOptions: 'object', // { "<game-key>": "NAME=value --arg" } — per-game launch options (lib/launch/launch-options.js)
    frameGenGames: 'object', // { "<game-key>": 2|3|4 } — per-game frame generation multiplier (lsfg-vk; lib/frame-gen/frame-gen-store.js)
    frameGenPerformance: 'boolean', // lsfg-vk light mode for every frame-generated game
    frameGenFpsCap: 'object', // { "<game-key>": false } — a PC (Heroic) game's base FPS cap switched off (on by default)
    frameGenFlowScale: 'object', // { "<game-key>": 0.75|0.5|0.25 } — lsfg-vk flow scale per game (1 = default, not stored)
    mangohud: 'object', // MangoHud overlay: { enabled (global default), preset, position, size, background, elements } — lib/mangohud/mangohud-store.js
    mangohudGames: 'object', // { "<game-key>": true|false } — per-game MangoHud override (no entry = the global default)
    protonDefaults: 'object', // { <switch id>: boolean } — the global defaults of the Proton switches (all off) — lib/proton/proton-store.js
    protonGames: 'object', // { "heroic-game-<appName>": { <switch id>: boolean } } — per-game Proton switch override
    protonGameValues: 'object', // { <game key>: { <value id>: string } } — per-game Proton values (monitor, FSR4 version); not portable
    seenTips: 'array', // ["<tip-id>"] — first-use tips already shown
    flatpakGrants: 'array', // [{ appId, path, at }] — record of the flatpak permissions granted by the launcher
    romRoot: 'string', // the common game folder (ES-DE layout: <romRoot>/<system>/) the emulators read besides their own lists — lib/emu-setup/rom-root.js
    biosDir: 'string', // the chosen BIOS folder ('' = <romRoot>/bios, or the EmuDeck / RetroDECK sibling) — lib/emu-setup/bios-import.js
    emuSeeds: 'object', // { <emulator id>: { at, file } } — the starting configs written by the launcher (lib/emu-setup/emu-seeds.js)
    hiddenGames: 'array', // ["<favorite-key>"] — games hidden one by one from the Games panel
    gamesSortMode: 'object', // { "<source-id|all>": "name"|"recent"|"playtime"|"added" } — Games panel sort order per source (R3)
    gamesViewMode: 'object', // { "<source-id>": "grid"|"list" } — Games panel grid/list view per source (ALL + every launcher separately)
    saveBackup: 'object', // { dir, auto } — target folder of the game save backups (default: ~/launchers-launcher-saves) — see lib/ipc/saves-ipc.js
    // the whitelists (allowed values) live in lib/prefs.js
    idleTimeout: 'number', // screensaver in minutes (0 = off)
    volumeStep: 'number', // L1/R1 volume step in %
    volumeMax: 'number', // cap of the launcher's volume buttons in % (100 = none)
    doNotDisturb: 'boolean', // false = do-not-disturb (kde-inhibit) while playing is off
    appAutoUpdate: 'boolean', // false = the added launchers/emulators are NOT updated in the background (lib/update/app-updates.js)
    appUpdates: 'object', // { lastRunAt, items } — the last background launcher update (lib/update/app-updates.js)
    forceCloseCombo: 'boolean', // false = holding PS + Select does NOT force close the app launched from the launcher
    tvExitHold: 'number', // how long ○ must be held to exit TV mode, in seconds
    // the whitelist is in lib/prefs.js
    screenDim: 'number', // software dimming of the launcher window in % (0 = full brightness)
    nightMode: 'number', // warm color filter: 0 = off, 1 = mild, 2 = strong
    autoSuspend: 'number', // auto-suspend after this many minutes of an idle launcher (0 = off)
    idleDisconnect: 'number', // disconnect the BT controllers after this many idle minutes (0 = off)
    disconnectOnExit: 'boolean', // false = quitting the launcher leaves the BT controllers connected (lib/bluetooth/quit-disconnect.js)
};

// THE "JSON object" test of the config (a parsed file, a stored value). Renderer input is checked by lib/validate.js `plainObject` (stricter:
// the prototype too). @param {unknown} v @returns {v is Record<string, any>}
function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

function matchesKeyType(value, kind) {
    switch (kind) {
        case 'object': return isPlainObject(value);
        case 'object-or-null': return value === null || isPlainObject(value);
        case 'array': return Array.isArray(value);
        case 'string': return typeof value === 'string';
        case 'boolean': return typeof value === 'boolean';
        case 'number': return typeof value === 'number' && Number.isFinite(value);
        default: return true;
    }
}

// Pure (no I/O): drops the KNOWN keys of the wrong type from the raw config object.
// -> { config: <fresh object without the bad keys>, dropped: [key names] }.
function normalizeConfigObject(raw) {
    const out = { ...raw };
    const dropped = [];
    for (const [key, kind] of Object.entries(KEY_TYPES)) {
        if (Object.prototype.hasOwnProperty.call(out, key) && !matchesKeyType(out[key], kind)) {
            delete out[key];
            dropped.push(key);
        }
    }
    return { config: out, dropped };
}

module.exports = { KEY_TYPES, isPlainObject, matchesKeyType, normalizeConfigObject };
