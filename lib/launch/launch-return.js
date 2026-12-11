// @ts-check
'use strict';

// Bringing the launcher back in front when a launch is over (lib/launch/launch-controller.js, every exit path): the ONE stored
// bring-back timer with its delay, and the return itself — the session closed, the window shown + focused, the renderer refreshed.
// Background: docs/dev/launching.md#the-launch-state-machine

/**
 * @param {Object} deps
 * @param {() => any} deps.getWindow        BrowserWindow | null (the window may be recreated)
 * @param {(channel: string, payload?: unknown) => void} deps.sendToRenderer   (guarded)
 * @param {ReturnType<typeof import('./launch-window.js').createLaunchWindowControl>} deps.windowControl
 *   `coverDesktopWithLauncher`, `cancelLauncherHide`, `hasYielded` (did the app take the screen — the return delay)
 * @param {{ clear: () => void }} deps.externalWatch   the external-PID watch (lib/launch/external-process-watch.js)
 * @param {{ end: () => { closedAppId: string|null, summary: any } }} deps.session   the session record (lib/launch/launch-session.js)
 * @param {() => void} deps.onLaunchSequenceEnd   the launcher is back — the foreground guard is armed again
 * @param {() => void} deps.ensureFront   after the return: make sure the window did get the focus (main: the guard's forced check)
 * @param {(appId: string|null) => void} deps.invalidateRecent   clears the derived "recently played" cache of the closed session's source
 * @param {() => any} deps.launchersPayload   a running-changed payload
 * @param {() => void} deps.onLauncherShown   e.g. start the "● RUNNING" poller
 * @param {(appId: string|null) => void} [deps.onSessionReturned]   the closed session's app id, once the launcher is back (main: the
 *   launcher it was played through may be closed, lib/launch/launcher-after-game.js)
 * @param {{ bringToFrontMs: number, bringToFrontAfterAppMs: number }} deps.timings
 */
function createLaunchReturn(deps) {
    const {
        getWindow, sendToRenderer, windowControl, externalWatch, session, onLaunchSequenceEnd, ensureFront, invalidateRecent,
        launchersPayload, onLauncherShown, onSessionReturned = () => {}, timings: T,
    } = deps;
    const { coverDesktopWithLauncher, cancelLauncherHide, hasYielded } = windowControl;

    // A stored, overridable timer: the `child` 'close' AND 'error' branches (or a wrapper quickly `exit 0`-ing + the real exit) must not
    // schedule two separate `bringToFront`s.
    // The default delay: short after an app that had taken the screen (its exit is the real end), the long one when it exited before that
    // (the `steam` wrapper's / a handed-over client's early exit while the game is still loading, a failed start) — and always for a
    // hand-over launch (`handsOverToClient`: what took the screen may have been the client's Big Picture / "Launching…" dialog).
    let bringToFrontTimer = null;
    let handsOver = false; // the current launch hands the game over to a client (set per launch: `setHandsOver`)

    /** @param {boolean} value */
    function setHandsOver(value) {
        handsOver = value;
    }

    function scheduleBringToFront(delay = hasYielded() && !handsOver ? T.bringToFrontAfterAppMs : T.bringToFrontMs) {
        // The launch is over (the game exited / failed): the renderer switches the loading screen from "<name> STARTING... / hold ○ =
        // cancel" to a neutral "returning" state for the delay below — a cancel would be meaningless (and misleading) by now.
        sendToRenderer('launcher-returning');
        coverDesktopWithLauncher();
        if (bringToFrontTimer) clearTimeout(bringToFrontTimer);
        bringToFrontTimer = setTimeout(() => {
            bringToFrontTimer = null;
            bringToFront();
        }, delay);
    }

    function bringToFront() {
        const win = getWindow();
        if (!win || win.isDestroyed()) return;
        if (bringToFrontTimer) { clearTimeout(bringToFrontTimer); bringToFrontTimer = null; }
        cancelLauncherHide();
        externalWatch.clear();
        // The session's length into `usage[appId].totalMs` + the running game closed. `closedAppId` tells `invalidateRecent()` WHICH launcher
        // closed (null on a spawn error/watchdog timeout, since no session ever started — correctly: then there is nothing to invalidate,
        // the derived playtime files cannot have changed).
        const { closedAppId, summary } = session.end();
        onLaunchSequenceEnd(); // the launch sequence is over — the foreground guard is armed again
        win.show();
        win.setFullScreen(true);
        win.focus();
        // The window waited behind the app, still mapped: `show()` no longer maps it on top, and a plain `focus()` may be refused (KWin
        // focus-stealing prevention) when something else is left in front — a client's main window, a Wine / crash dialog. No `blur` would
        // follow (we never had the focus), so the guard is asked explicitly.
        ensureFront();
        sendToRenderer('app-closed', summary || undefined);
        // Fresh payload: the recently played strips (steam/retroarch derived) should refresh after a game even if the "● RUNNING" set did not change
        // meanwhile. By passing `closedAppId` the caller (usage.invalidateDerivedRecent) ONLY clears the actually affected source, not all 6.
        invalidateRecent(closedAppId);
        sendToRenderer('running-changed', launchersPayload());
        onLauncherShown();
        onSessionReturned(closedAppId);
    }

    return { scheduleBringToFront, bringToFront, setHandsOver };
}

module.exports = { createLaunchReturn };
