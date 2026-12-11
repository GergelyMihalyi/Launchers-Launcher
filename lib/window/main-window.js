// @ts-check
'use strict';

// Creating + hardening the kiosk window. The caller passes Electron's `BrowserWindow` — the module does not require electron (so it is
// testable). `test/contracts/window-hardening.test.js` guards the `webPreferences` and the wiring of the guards at source level.

const path = require('path');
const { pathToFileURL } = require('url');

// The renderer's entry page (the sidebar layout; the earlier classic carousel lives on the `classic-ui` git branch).
const ENTRY_PAGE = 'index.html';

/** @param {string} repoRoot */
function entryPagePath(repoRoot) {
    return path.join(repoRoot, ENTRY_PAGE);
}

/** The `file://` URL of the entry page — the only one the navigation lock allows. @param {string} repoRoot */
function entryPageUrl(repoRoot) {
    return pathToFileURL(entryPagePath(repoRoot)).href;
}

// The window background shows until the first paint (before the renderer CSS loads) — a neutral dark close to the `--bg` of the dark
// color schemes, so it does not flash.
const WINDOW_BG = '#0a0a0f';

/**
 * Created HIDDEN and not fullscreen: the page loads while the startup outputs switch, and lib/startup/window-reveal.js shows the window
 * straight into fullscreen after it. NOT `fullscreen: true` here — on Linux that maps the window at once despite `show: false`.
 * @param {string} preloadPath
 * @param {string} [iconPath] the window icon (PNG; the logo) — X11 uses it, Wayland takes the icon from the `.desktop` file
 */
function mainWindowOptions(preloadPath, iconPath) {
    return {
        show: false,
        frame: false,
        backgroundColor: WINDOW_BG,
        ...(iconPath ? { icon: iconPath } : {}),
        webPreferences: {
            preload: preloadPath,
            contextIsolation: true,
            nodeIntegration: false,
            // Also the Electron 20+ default — spelled out because the preload depends on it (it cannot `require` a local file, see the
            // "Preload and the sandbox" section of docs/dev/architecture.md).
            sandbox: true,
            // There is no text field (the on-screen keyboard has its own DOM); on Linux Chromium would download a spell-check dictionary
            // from the Google CDN.
            spellcheck: false,
        },
    };
}

/**
 * Navigation lock: the kiosk window never leaves its own entry page (`ENTRY_PAGE`) — an accidental `<a href>` / drag-and-drop /
 * `window.open` would otherwise navigate the whole window away, with no way back by controller. The renderer's own `location.reload()`
 * is not a `will-navigate`.
 * @param {any} contents `webContents`
 * @param {string|string[]} entryUrls the `file://` URL(s) of the entry page(s)
 * @param {{ warn: (msg: string) => void }} log
 */
function guardNavigation(contents, entryUrls, log) {
    const allowed = new Set(Array.isArray(entryUrls) ? entryUrls : [entryUrls]);
    contents.setWindowOpenHandler(({ url }) => {
        log.warn(`navigation lock: window.open blocked (${url})`);
        return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
        if (allowed.has(url.split('#')[0])) return;
        event.preventDefault();
        log.warn(`navigation lock: will-navigate blocked (${url})`);
    });
}

/**
 * Permission lock: the launcher's UI needs no web permission (pads = the Gamepad API, fullscreen = main's `setFullScreen`, clipboard /
 * notifications / devices through main) — so every request (camera, microphone, notifications, geolocation, MIDI, USB / HID / serial,
 * clipboard read …) and every permission check is refused. Without this Electron GRANTS them by default: a stray page or a compromised
 * renderer would get the camera without asking. A refused REQUEST is logged (WARN) — it means a new feature needs one; checks are silent
 * (`navigator.permissions.query` / the device APIs ask them in bursts).
 * @param {{ setPermissionRequestHandler: (fn: any) => void, setPermissionCheckHandler: (fn: any) => void }} session the window's
 *   `webContents.session`
 * @param {{ warn: (msg: string) => void }} log
 */
function denyPermissions(session, log) {
    session.setPermissionRequestHandler((_contents, permission, callback) => {
        log.warn(`permission lock: ${permission} request refused`);
        callback(false);
    });
    session.setPermissionCheckHandler(() => false);
}

/**
 * Renderer crash: without this a dying renderer (OOM, GPU driver) leaves an empty window while the main process lives. Reload; above
 * the `guard` limit `onGiveUp()` (the caller decides: relaunch in safe mode / quit).
 * @param {any} contents `webContents`
 * @param {{ guard: { record: () => string, count: () => number }, limit: number,
 *   log: ((msg: string) => void) & { warn: (msg: string) => void, error: (msg: string) => void },
 *   onGiveUp: () => void }} o
 */
function watchRendererCrashes(contents, { guard, limit, log, onGiveUp }) {
    contents.on('render-process-gone', (event, details) => {
        if (details.reason === 'clean-exit') return;
        const verdict = guard.record();
        log.error(`renderer crash: ${details.reason} (exit ${details.exitCode}) — ${guard.count()}/${limit}`);
        if (verdict === 'reload') {
            if (!contents.isDestroyed()) contents.reload();
            return;
        }
        onGiveUp();
    });
    // Log only: Chromium's hang monitor needs input events sent to the page — with Gamepad-API input it practically never fires. A hang
    // is caught by the heartbeat watchdog (lib/window/renderer-watchdog.js), which crashes the renderer into the reload above.
    contents.on('unresponsive', () => log.warn('the renderer is not responding'));
    contents.on('responsive', () => log('the renderer responds again'));
}

/**
 * Log line of the GPU (and other helper) process going away (on the `app` `child-process-gone`): Chromium falls back by itself, but it
 * should leave a trace in the log.
 * @param {{ type: string, reason: string, exitCode: number, name?: string }} details
 * @param {{ warn: (msg: string) => void, error: (msg: string) => void }} log
 */
function logChildProcessGone(details, log) {
    if (details.reason === 'clean-exit') return;
    const line = `${details.type} process gone: ${details.reason} (exit ${details.exitCode})${details.name ? ` [${details.name}]` : ''}`;
    if (details.type === 'GPU') log.error(line);
    else log.warn(line);
}

/**
 * The launcher window: created (hidden) with the hardened options, navigation + permission lock, crash guard, the entry page.
 * @param {Object} deps
 * @param {new (opts: any) => any} deps.BrowserWindow
 * @param {string} deps.preloadPath
 * @param {string} [deps.iconPath] the window icon (PNG)
 * @param {string} deps.indexPath absolute path of the entry page to load (`entryPagePath`)
 * @param {string|string[]} deps.indexUrl the `file://` URL(s) the navigation lock allows (`entryPageUrl`)
 * @param {Parameters<typeof watchRendererCrashes>[1]} deps.crash
 * @param {Parameters<typeof watchRendererCrashes>[1]['log']} deps.log
 * @param {Array<(win: any) => void>} [deps.watchers] further watchers of the window, wired BEFORE the page loads (the renderer start check,
 *   the hang watchdog)
 */
function createMainWindow({ BrowserWindow, preloadPath, iconPath, indexPath, indexUrl, crash, log, watchers = [] }) {
    const win = new BrowserWindow(mainWindowOptions(preloadPath, iconPath));
    guardNavigation(win.webContents, indexUrl, log);
    denyPermissions(win.webContents.session, log);
    watchRendererCrashes(win.webContents, crash);
    for (const watch of watchers) watch(win);
    win.loadFile(indexPath);
    return win;
}

module.exports = {
    ENTRY_PAGE, entryPagePath, entryPageUrl,
    WINDOW_BG, mainWindowOptions, guardNavigation, denyPermissions, watchRendererCrashes, logChildProcessGone, createMainWindow,
};
