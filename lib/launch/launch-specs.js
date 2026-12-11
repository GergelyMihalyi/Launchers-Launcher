// @ts-check
'use strict';

// The pure cmd/args builders of the game launches (Steam/Heroic/RetroArch/Lutris/RPCS3, the native ↔ flatpak variant) + the
// "recently played" meta of the path-based emulators + the game name booked with a spawn (`withName`). No I/O —
// lib/ipc/launch-ipc.js uses (and re-exports) them.
// Background: docs/dev/launching.md

/** @typedef {import('../types.js').Launcher} Launcher */

const { catalogAppId, flatpakRunAppId } = require('../flatpak/flatpak-parse.js');
const { isSteamLauncher } = require('../launchers/steam-library.js');
const { HEROIC_FLATPAK_ID } = require('../launchers/heroic-library.js');
const { RETROARCH_FLATPAK_ID } = require('../launchers/retroarch-library.js');
const { RPCS3_FLATPAK_ID } = require('../launchers/rpcs3-library.js');
const { launchParamsFor } = require('../../shared/launcher-registry.js');
const { gameKey } = require('../../shared/game-key.js');
const { str } = require('../validate.js');

// --- Pure arg builders ---

// The "Steam Big Picture" launcher card's flags (`-gamepadui -tenfoot`) + the chosen game's URI in ONE call.
// The launcher hides as usual and comes back when the `child` closes, exactly as with the Big Picture card.
function steamGameArgs(appid) {
    return ['-gamepadui', '-tenfoot', `steam://rungameid/${appid}`];
}

// The actual spawn/exec `cmd`/`args` by the added Steam launcher, with any trailing argument list: native →
// `steam <extraArgs>`; flatpak → `flatpak run com.valvesoftware.Steam <extraArgs>`; no steam launcher → native fallback.
// Both Steam call paths use it: `steamLaunchSpec()` and `raiseSteamBigPicture()`.
function steamExecSpec(steamLauncher, extraArgs) {
    const flatpakId = steamLauncher && steamLauncher.cmd === 'flatpak' ? flatpakRunAppId(steamLauncher.args) : null;
    if (flatpakId) return { cmd: 'flatpak', args: ['run', flatpakId, ...extraArgs] };
    return { cmd: 'steam', args: extraArgs };
}

// A flatpak-shaped (`['run', <appid>, …app args]`) game launch according to the added launcher's VARIANT:
// native launcher (`cmd` ≠ 'flatpak') → `<cmd> …app args`; flatpak / not added → `flatpak run <appid> …`
// unchanged. So the emulator/Heroic/RetroArch arg builders can stay flatpak-shaped (and their tests too).
/** @param {Launcher|undefined|null} launcher @param {string[]} flatpakArgs */
function variantExecSpec(launcher, flatpakArgs) {
    if (launcher && launcher.cmd && launcher.cmd !== 'flatpak' && flatpakArgs[0] === 'run') {
        return { cmd: launcher.cmd, args: flatpakArgs.slice(2) };
    }
    return { cmd: 'flatpak', args: flatpakArgs };
}

function steamLaunchSpec(steamLauncher, appid) {
    return steamExecSpec(steamLauncher, steamGameArgs(appid));
}

// Finds Steam among the added launchers (by the shared `isSteamLauncher`: id `'steam'` OR native
// `cmd: 'steam'` OR flatpak `com.valvesoftware.Steam`) — called by `launchSteamGame` AND `raiseSteamBigPicture()`.
function findSteamLauncher(launchers) {
    return (launchers || []).find(isSteamLauncher);
}

// A numeric id from the renderer (a Steam appid, a Lutris game id) goes into a `steam://` / `lutris:` URI: digits only (the width of
// `steamAppIdOf` in shared/game-key.js), a safe integer is taken too. Anything else → null (the launch is refused).
/** @param {unknown} v @returns {string | null} */
function numericId(v) {
    const s = typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : v;
    return typeof s === 'string' && /^\d{1,12}$/.test(s) ? s : null;
}

// The payload is either a bare appid OR { appid, ... } (the games panel also sends `name`/`cover` — the name goes to the usage
// entry; Steam recents come from the appmanifest `LastPlayed` at read time, so the launch itself needs only the appid).
function steamAppId(payload) {
    return numericId((payload && typeof payload === 'object') ? payload.appid : payload);
}

// Heroic's `heroic://launch?...` deep link (reverse-engineered from Heroic's app.asar) + `--no-gui`
// (headless — the spawned process lives as long as the game, so unlike Steam the `close` REALLY means
// the game closed).
// Both values are URI-encoded: an `&` / `#` in an app name must not add a parameter (Heroic reads them with URLSearchParams).
function heroicGameArgs(appName, runner) {
    return [
        'run', HEROIC_FLATPAK_ID, '--no-gui',
        `heroic://launch?appName=${encodeURIComponent(appName)}&runner=${encodeURIComponent(runner)}`,
    ];
}

// The optional 4th `meta` argument of `spawnGame` — source of the launch-time "recently played"
// (`recordRecentGame`) for the recently played strips. See lib/recent/usage.js.
function heroicMeta(appName, runner, name, cover) {
    return {
        launcherId: 'heroic', key: gameKey('heroic', appName), name, cover, kind: 'heroic',
        params: { appName, runner },
    };
}

// The `retroarch` process is the running emulator itself -> the shared `spawnGame()` flow fits it
// unchanged (like launch-app).
function retroarchGameArgs(core, romPath) {
    return ['run', RETROARCH_FLATPAK_ID, '-L', core, romPath];
}

// Lutris's `lutris:rungameid/<numeric-id>` URI (per `lutris --help` — the Steam `steam://rungameid/<appid>`
// pattern). ⚠️ NOT tested live — the Lutris client's lifecycle (does it stay running until `close` like Heroic
// `--no-gui`, or forward to an already running instance and exit immediately like Steam) is to be verified
// on the machine.
function lutrisGameArgs(id) {
    return [`lutris:rungameid/${id}`];
}

// A launch that hands the game over to a client which may already run: the `steam` wrapper passes its `steam://…` URI on and exits,
// Lutris may do the same with `lutris:…`. The spawned process's exit then says nothing about the game — lib/launch/launch-controller.js
// keeps the long return delay for it even after something took the screen (Big Picture, a "Launching…" dialog).
const HAND_OVER_URI = /^(steam:\/\/|lutris:)/;
function handsOverToClient(args) {
    return Array.isArray(args) && args.some((a) => HAND_OVER_URI.test(String(a)));
}

// The actual spawn `cmd`/`args` by the added Lutris launcher (native OR flatpak — variant picker): native →
// `lutris lutris:rungameid/<id>`; flatpak → `flatpak run net.lutris.Lutris lutris:rungameid/<id>`. The
// `steamLaunchSpec` pattern, with `catalogAppId` to extract the flatpak appid.
function lutrisLaunchSpec(lutrisLauncher, id) {
    if (lutrisLauncher && lutrisLauncher.cmd === 'flatpak') {
        return { cmd: 'flatpak', args: ['run', catalogAppId(lutrisLauncher), ...lutrisGameArgs(id)] };
    }
    return { cmd: (lutrisLauncher && lutrisLauncher.cmd) || 'lutris', args: lutrisGameArgs(id) };
}

// The payload is a bare id OR { id, ... } (the `steamAppId` pattern).
function lutrisGameId(payload) {
    return numericId((payload && typeof payload === 'object') ? payload.id : payload);
}

// The `rpcs3` process is the running emulator itself → the shared `spawnGame()` flow fits. The `"%RPCS3_GAMEID%:<TITLE_ID>"`
// form is RPCS3's documented "boot by title ID" (RPCS3 resolves the path from its own `games.yml`).
// ⚠️ DELIBERATELY no `--no-gui`: with it, after closing the game RPCS3 brought back its classic (non-controller) main window;
// the controller Big Picture Mode has to be enabled in RPCS3, and `--no-gui` suppressed it.
// Background: docs/dev/launchers/rpcs3.md
function rpcs3GameArgs(titleId) {
    return [`%RPCS3_GAMEID%:${titleId}`];
}

// The actual spawn `cmd`/`args` by the added RPCS3 launcher (native AppImage OR flatpak, the `lutrisLaunchSpec`
// pattern): native → `rpcs3 %RPCS3_GAMEID%:<id>`; flatpak → `flatpak run net.rpcs3.RPCS3 %RPCS3_GAMEID%:<id>`
// (DELIBERATELY no `--no-gui`, see `rpcs3GameArgs`). No rpcs3 launcher added → native fallback (`rpcs3`).
function rpcs3LaunchSpec(rpcs3Launcher, titleId) {
    if (rpcs3Launcher && rpcs3Launcher.cmd === 'flatpak') {
        return { cmd: 'flatpak', args: ['run', RPCS3_FLATPAK_ID, ...rpcs3GameArgs(titleId)] };
    }
    return { cmd: (rpcs3Launcher && rpcs3Launcher.cmd) || 'rpcs3', args: rpcs3GameArgs(titleId) };
}

// --- "Recently played" meta of the path-based emulators ---
// The 4th `meta` argument of `spawnGame` — ONLY for emulators booked at launch time (not `derivedRecent` in the registry);
// derived sources have none. `params` are the registry's `launchParams` (the first — `path` — raw, the rest `|| null`):
// needed for the cover download and for relaunching a favorite / recently played entry.
/**
 * @param {{ id: string, launchParams: string[], derivedRecent?: boolean }} entry the registry row
 * @param {string} id the stable game id (`<x>GameId`)
 * @param {Record<string, any>} p the payload
 */
function emulatorRecentMeta(entry, id, p) {
    if (entry.derivedRecent) return undefined;
    return {
        launcherId: entry.id, key: gameKey(entry.id, id), name: p.name, cover: p.cover, kind: entry.id,
        params: launchParamsFor(entry, p),
    };
}

/** The longest game name booked into `usage` (the favorites' text limit). */
const GAME_NAME_MAX = 300;

/**
 * `extra` + the launch payload's shown `name` (validated; a missing one leaves `extra` as it is) — spawnGame books it into the game's
 * `usage` entry, the Playtime view's name for a game no library lookup resolves.
 * @param {{ env?: Record<string, string> } | undefined} extra @param {any} payload
 * @returns {{ env?: Record<string, string>, name?: string } | undefined}
 */
function withName(extra, payload) {
    const name = str(payload && payload.name, GAME_NAME_MAX);
    return name ? { ...(extra || {}), name } : extra;
}

module.exports = {
    steamGameArgs, steamExecSpec, steamLaunchSpec, variantExecSpec, findSteamLauncher, steamAppId, heroicGameArgs, heroicMeta, retroarchGameArgs,
    lutrisGameArgs, lutrisLaunchSpec, lutrisGameId, rpcs3GameArgs, rpcs3LaunchSpec, emulatorRecentMeta, handsOverToClient,
    withName,
};
