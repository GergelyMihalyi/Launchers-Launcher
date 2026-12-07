// @ts-check
// The game keys — ONE format for the main process and the renderer:
//
//   `<source>-game-<id>`         a game of a launcher / emulator: the `spawnGame()` appId, `usage`, `recentGames`, favorites, collections,
//                                the per-game settings (steam-game-<appid>, heroic-game-<appName>, lutris-game-<id>, pcsx2-game-<serial> …)
//   `retroarch:<system>:<label>` a RetroArch playlist row (recent, favorites, collections, a manual cover)
//   `retroarch-rom:<path>`       a RetroArch ROM's per-game settings (launch options, frame generation, MangoHud — the label is not known
//                                at launch time); every RetroArch launch itself is the one shared `retroarch-game` appId
//
// - main process:  require('../shared/game-key.js')
// - renderer:      <script src="shared/game-key.js"> (globals, renderer/globals.d.ts)

(function (root) {
    const GAME_KEY_RE = /^([a-z0-9]+)-game-(.+)$/;
    const RETROARCH_ENTRY_RE = /^retroarch:([^:]+):(.+)$/;
    const RETROARCH_ROM_PREFIX = 'retroarch-rom:';
    /** Every RetroArch launch's `spawnGame()` appId (no ROM-level appId: the per-ROM settings use `retroarchRomKey`). */
    const RETROARCH_LAUNCH_APP_ID = 'retroarch-game';

    /** `<source>-game-<id>`. @param {string} source @param {string | number} id */
    function gameKey(source, id) {
        return `${source}-game-${id}`;
    }

    /** `{ source, id }` of a `<source>-game-<id>` key, or null. @param {unknown} key @returns {{ source: string, id: string } | null} */
    function parseGameKey(key) {
        const m = GAME_KEY_RE.exec(typeof key === 'string' ? key : '');
        return m ? { source: m[1], id: m[2] } : null;
    }

    /** The appid of a `steam-game-<appid>` key (digits only), or null. @param {unknown} key */
    function steamAppIdOf(key) {
        const k = parseGameKey(key);
        return k && k.source === 'steam' && /^\d{1,12}$/.test(k.id) ? k.id : null;
    }

    /** `retroarch:<system>:<label>`. @param {string} system @param {string} label */
    function retroarchEntryKey(system, label) {
        return `retroarch:${system}:${label}`;
    }

    /** `{ system, label }` of a `retroarch:<system>:<label>` key, or null. @param {unknown} key */
    function parseRetroarchEntryKey(key) {
        const m = RETROARCH_ENTRY_RE.exec(typeof key === 'string' ? key : '');
        return m ? { system: m[1], label: m[2] } : null;
    }

    /** `retroarch-rom:<path>`. @param {string} romPath */
    function retroarchRomKey(romPath) {
        return `${RETROARCH_ROM_PREFIX}${romPath}`;
    }

    /** The ROM path of a `retroarch-rom:<path>` key, or null. @param {unknown} key */
    function retroarchRomPathOf(key) {
        return typeof key === 'string' && key.startsWith(RETROARCH_ROM_PREFIX) && key.length > RETROARCH_ROM_PREFIX.length
            ? key.slice(RETROARCH_ROM_PREFIX.length) : null;
    }

    /** The launcher a `spawnGame()` appId belongs to: `<launcher>-game-<id>` → `<launcher>`, `retroarch-game` → `retroarch`, a bare launcher id
     *  (a card launch) as it is. @param {unknown} appId @returns {string | null} */
    function launcherIdOfAppId(appId) {
        if (typeof appId !== 'string' || !appId) return null;
        if (appId === RETROARCH_LAUNCH_APP_ID) return 'retroarch';
        const k = parseGameKey(appId);
        return k ? k.source : appId;
    }

    const api = {
        RETROARCH_LAUNCH_APP_ID, gameKey, parseGameKey, steamAppIdOf, retroarchEntryKey, parseRetroarchEntryKey, retroarchRomKey,
        retroarchRomPathOf, launcherIdOfAppId,
    };
    Object.assign(root, api);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
