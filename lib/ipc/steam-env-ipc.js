// @ts-check
'use strict';

// The Steam env wrapper IPC. A Steam game gets the per-game env (Proton switches, MangoHud, frame generation) through its launch option
// `<wrapper> %command%`: the wrapper reads an env file the launcher keeps up to date (lib/steam-env/). Here: a game's status for the
// details view (`get-steam-env-game`), its launch option with the wrapper put on the clipboard (`copy-steam-launch-option` — Steam's own
// files are never written), the games whose launch option runs it (`get-steam-env-games`, the cover badges), and the env files:
// `prepareGame(appid)` right before a launch from the launcher (with the current display's FPS cap), `resync()` at startup and after a
// setting change (every installed Steam game; a file is rewritten only when it changed). Native Steam only: the flatpak Steam's
// sandbox does not see the wrapper. Background: docs/dev/proton.md#steam-games

const { requireDeps } = require('./require-deps.js');
const { STEAM_FLATPAK_ID } = require('../launchers/steam-library.js');
const { appVariant } = require('../xdg.js');
const files = require('../steam-env/steam-env-files.js');
const { withWrapper, launchOptionHasWrapper } = require('../steam-env/steam-launch-option.js');
const { readSteamConfig, listWrappedSteamAppIds } = require('../proton/steam-proton-config.js');
const { gameKey, steamAppIdOf } = require('../../shared/game-key.js');
const { mergeGameEnv } = require('../launch/game-launch-env.js');
const { launchOptionRunsMangoHud } = require('../frame-gen/zink-fps-limit.js');

/**
 * @typedef {(key: string, opts?: { quiet?: boolean, hostPreload?: boolean }) => Record<string, string>} EnvProvider
 */

/**
 * @param {Object} deps
 * @param {((msg: string) => void) & { warn: (msg: string) => void, error: (msg: string) => void }} deps.log
 * @param {string} deps.repoRoot the wrapper's source is `bin/launchers-launcher-steam-env.sh` in it
 * @param {(text: string) => Promise<{ ok: boolean, via?: string }>} deps.writeClipboard puts a text on the clipboard + reads it back (lib/clipboard-text.js)
 * @param {() => string} deps.defaultSteamRoot
 * @param {(steamRoot: string) => any} deps.findInstalledSteamGames the installed Steam games (`[{ appid }]`, maybe a Promise)
 * @param {() => EnvProvider[]} deps.envProviders the per-feature env of a game (lib/ipc/ipc-groups.js `launchEnvs`)
 * @param {(key: string, opts?: { quiet?: boolean }) => Promise<Record<string, string>>} deps.fpsCapEnv the base-FPS cap with frame generation
 * @param {typeof files} [deps.envFiles] for tests
 * @param {(steamRoot: string) => { launchOptions: Record<string, string>, localConfigFound: boolean }} [deps.readConfig] for tests
 * @param {() => boolean} [deps.isFlatpakSteam] for tests
 */
function createSteamEnvHandlers(deps) {
    const {
        log, repoRoot, writeClipboard, defaultSteamRoot, findInstalledSteamGames, envProviders, fpsCapEnv,
        envFiles = files, readConfig = readSteamConfig,
        isFlatpakSteam = () => appVariant(STEAM_FLATPAK_ID) === 'flatpak' || defaultSteamRoot().includes(`/${STEAM_FLATPAK_ID}/`),
    } = deps;
    requireDeps(deps, ['log', 'repoRoot', 'writeClipboard', 'defaultSteamRoot', 'findInstalledSteamGames', 'envProviders', 'fpsCapEnv'], 'createSteamEnvHandlers');

    /** @param {string} appid */
    function launchOptionOf(appid) {
        const cfg = readConfig(defaultSteamRoot());
        return { option: cfg.launchOptions[appid] || '', seen: cfg.localConfigFound };
    }

    /**
     * The env of a game from every feature (+ the FPS cap with frame generation).
     * @param {string} appid @param {boolean} quiet
     */
    async function gameEnv(appid, quiet) {
        const key = gameKey('steam', appid);
        /** @type {Record<string, string>} */
        let cap = {};
        try { cap = await fpsCapEnv(key, { quiet }); } catch (err) { log(`[steam-env] FPS cap error (${key}): ${err.message}`); }
        let clientOverlay = false; // the game's launch option runs MangoHud itself: a Zink FPS cap keeps its overlay
        try { clientOverlay = launchOptionRunsMangoHud(launchOptionOf(appid).option); } catch { /* no Steam config: none */ }
        // `hostPreload`: the wrapper runs on the host and appends `NAME+` keys to the list Steam set (MangoHud's OpenGL shim)
        return mergeGameEnv(key, [...envProviders().map((fn) => fn(key, { quiet, hostPreload: true })), cap], log, quiet, { clientOverlay });
    }

    /**
     * `{ ok, available, supported, wrapped, seen, option }` — `available: false` = not a Steam game key; `supported: false` = the flatpak
     * Steam; `seen: false` = no `localconfig.vdf` yet (Steam never ran); `option` = the game's current launch option.
     * @param {unknown} key
     */
    function getGame(key) {
        const appid = steamAppIdOf(key);
        if (!appid) return { ok: true, available: false };
        if (isFlatpakSteam()) return { ok: true, available: true, supported: false, wrapped: false, seen: false, option: '' };
        try {
            const { option, seen } = launchOptionOf(appid);
            return { ok: true, available: true, supported: true, wrapped: launchOptionHasWrapper(option), seen, option };
        } catch (err) {
            log.warn(`[steam-env] Steam config read failed: ${err.message}`);
            return { ok: false, available: true };
        }
    }

    /**
     * Puts the game's launch option — its own text with the wrapper added — on the clipboard: `{ ok, text, wrapped, copied }` (`wrapped` =
     * it was already there, the text is copied anyway; `copied` = the clipboard reads back as `text` — when it does not, the renderer
     * shows the line for typing).
     * @param {unknown} key
     */
    async function copyLaunchOption(key) {
        const appid = steamAppIdOf(key);
        if (!appid || isFlatpakSteam()) return { ok: false };
        let text;
        let wrapped;
        try {
            envFiles.installWrapper(repoRoot); // it must exist by the time the user pastes the line
            const { option } = launchOptionOf(appid);
            text = withWrapper(option, envFiles.wrapperPath());
            wrapped = launchOptionHasWrapper(option);
        } catch (err) {
            log.error(`[steam-env] copy failed (${key}): ${err.message}`);
            return { ok: false };
        }
        let copied = false;
        let via = '';
        try {
            const res = await writeClipboard(text);
            copied = !!(res && res.ok);
            via = res && res.via ? ` (${res.via})` : '';
        } catch (err) {
            log.warn(`[steam-env] clipboard error (${key}): ${err.message}`);
        }
        if (copied) log(`[steam-env] ${key}: launch option on the clipboard${via}`);
        else log.warn(`[steam-env] ${key}: the clipboard did not take the launch option${via} — shown for typing`);
        return { ok: true, text, wrapped, copied };
    }

    /** `{ ok, games: [<appid>] }` — the games whose launch option runs the wrapper (the cover badges only show for them). */
    function listGames() {
        if (isFlatpakSteam()) return { ok: true, games: [] };
        try {
            return { ok: true, games: listWrappedSteamAppIds(defaultSteamRoot(), readConfig) };
        } catch (err) {
            log.warn(`[steam-env] Steam config read failed: ${err.message}`);
            return { ok: false, games: [] };
        }
    }

    /**
     * Right before a launch from the launcher: the game's env file, fresh (with the current display's FPS cap). Never throws.
     * @param {string} appid
     */
    async function prepareGame(appid) {
        if (isFlatpakSteam()) return;
        try {
            const env = await gameEnv(appid, false);
            const res = envFiles.writeGameEnv(appid, env);
            const names = Object.keys(env);
            if (names.length && !launchOptionHasWrapper(launchOptionOf(appid).option)) {
                // Steam saves its launch options when a game starts / quits: a line pasted since its last save already runs now.
                log.warn(`[steam-env] ${gameKey('steam', appid)}: ${names.join(' ')} — the launch option Steam last saved lacks the wrapper `
                    + '(unless it was pasted since), the game will not get them');
            } else if (res !== 'unchanged') {
                log(`[steam-env] ${gameKey('steam', appid)}: env file ${res}${names.length ? ` (${names.join(' ')})` : ''}`);
            }
        } catch (err) {
            log.error(`[steam-env] env file error (${appid}): ${err.message}`);
        }
    }

    // One resync at a time; a request during a run asks for one more after it (a setting change must not be lost).
    let running = null;
    let again = false;

    async function resyncOnce() {
        envFiles.installWrapper(repoRoot);
        const installed = await Promise.resolve(findInstalledSteamGames(defaultSteamRoot()));
        const appids = new Set((Array.isArray(installed) ? installed : []).map((g) => String(g && g.appid)).filter((a) => /^\d+$/.test(a)));
        for (const appid of envFiles.listGameEnvFiles()) appids.add(appid); // an uninstalled game's file goes away
        let changed = 0;
        for (const appid of appids) {
            if (envFiles.writeGameEnv(appid, await gameEnv(appid, true)) !== 'unchanged') changed++;
        }
        if (changed) log(`[steam-env] ${changed} env file(s) updated`);
    }

    /** Every installed Steam game's env file (+ the wrapper itself). Never rejects. */
    function resync() {
        if (isFlatpakSteam()) return Promise.resolve();
        if (running) {
            again = true;
            return running;
        }
        running = (async () => {
            do {
                again = false;
                try {
                    await resyncOnce();
                } catch (err) {
                    log.error(`[steam-env] resync failed: ${err.message}`);
                }
            } while (again);
            running = null;
        })();
        return running;
    }

    return { getGame, copyLaunchOption, listGames, prepareGame, resync };
}

/**
 * @param {Parameters<typeof createSteamEnvHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerSteamEnvIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerSteamEnvIpc');
    const h = createSteamEnvHandlers(deps);
    ipcMain.handle('get-steam-env-game', (event, key) => h.getGame(key));
    ipcMain.handle('copy-steam-launch-option', (event, key) => h.copyLaunchOption(key));
    ipcMain.handle('get-steam-env-games', () => h.listGames());
    return h;
}

module.exports = { createSteamEnvHandlers, registerSteamEnvIpc };
