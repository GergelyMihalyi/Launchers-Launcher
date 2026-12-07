// @ts-check
'use strict';

// The record of the one game/app session launched from the launcher: its playtime (measured on the monotonic clock, booked when the
// session ends) and the running game the home screen offers as "▶ Back to the game" (`active-session` push, window activation on resume).
// The state machine (lib/launch/launch-controller.js) opens it on a real `spawn` / a successful `switchToRunning` and closes it in
// `bringToFront()` — every exit path — so the measurement is always closed.
// Background: docs/dev/launching.md#cancel-resume-session-summary

const { flatpakRunAppId } = require('../flatpak.js');

// Queries tried for activating the game's window: the configured WM match, the game name, the flatpak app id or the command name.
function windowQueries(cmd, args, meta) {
    const q = [];
    if (meta && meta.wmMatch) q.push(String(meta.wmMatch));
    if (meta && meta.name) q.push(String(meta.name));
    const fp = cmd === 'flatpak' ? flatpakRunAppId(args) : null;
    if (fp) q.push(fp);
    else if (cmd) q.push(String(cmd).split('/').pop() || '');
    return [...new Set(q.filter(Boolean))];
}

/**
 * @param {Object} deps
 * @param {() => number} deps.now                                   monotonic clock (a suspend must not count as playtime)
 * @param {(appId: string, ms: number) => number|null} deps.recordUsageDuration  the session length into `usage` → total ms | null
 * @param {() => number|null} deps.todayPlaytimeMs                  today's total (the measure of the playtime reminder)
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {(query: string) => Promise<boolean>} deps.activateWindow KWin WindowsRunner
 * @param {(msg: string) => void} deps.log
 */
function createLaunchSession(deps) {
    const { now, recordUsageDuration, todayPlaytimeMs, sendToRenderer, activateWindow, log } = deps;

    // One launch sequence is active at a time (the launcher hides, one game runs), so one pair is enough. Only `begin()` sets it — not the
    // spawn watchdog / immediate error branch (where 'spawn' never fired), so there is no false measurement.
    let sessionAppId = null;
    let sessionStartedAt = 0;

    // The running game ("▶ Back to the game"): after sleep / Alt-Tab the launcher may come to the front while the game is alive — the home
    // screen's Continue bar then shows a "BACK" item. Changes go out as an `active-session` push.
    /** @type {{ appId: string, name: string, cover: string|null, queries: string[] } | null} */
    let activeSession = null;

    function publicSession() {
        return activeSession ? { appId: activeSession.appId, name: activeSession.name, cover: activeSession.cover } : null;
    }

    function begin(appId, cmd, args, meta) {
        sessionAppId = appId;
        sessionStartedAt = now();
        activeSession = {
            appId, name: (meta && meta.name) ? String(meta.name) : appId, cover: (meta && meta.cover) || null,
            queries: windowQueries(cmd, args, meta),
        };
        sendToRenderer('active-session', publicSession());
    }

    // Books the playtime and closes the running game. `closedAppId` = the session's appId (null when none was open: a spawn error /
    // watchdog timeout — then nothing derived can have changed); `summary` = `{ appId, sessionMs, totalMs, todayMs }`, the `app-closed`
    // payload (the renderer's session summary toast), or null.
    function end() {
        const closedAppId = sessionAppId;
        let summary = null;
        if (sessionAppId && sessionStartedAt) {
            const sessionMs = now() - sessionStartedAt;
            let totalMs = null;
            try { totalMs = recordUsageDuration(sessionAppId, sessionMs); } catch (err) { /* best effort */ }
            let todayMs = null;
            try { todayMs = todayPlaytimeMs(); } catch (err) { /* best effort */ }
            summary = {
                appId: sessionAppId, sessionMs,
                totalMs: typeof totalMs === 'number' ? totalMs : null, todayMs: typeof todayMs === 'number' ? todayMs : null,
            };
        }
        sessionAppId = null;
        sessionStartedAt = 0;
        if (activeSession) {
            activeSession = null;
            sendToRenderer('active-session', null);
        }
        return { closedAppId, summary };
    }

    // ✕ on the home screen's "BACK" item: activates the running game's window (KDE: KWin; no window activation on GNOME). The caller hides
    // the launcher on `ok`, so the game is visible even without an activated window. `{ ok, activated }`; no session → ok: false.
    async function activate() {
        const s = activeSession;
        if (!s) return { ok: false, activated: false };
        let activated = false;
        for (const q of s.queries) {
            try {
                if (await activateWindow(q)) { activated = true; break; }
            } catch (err) {
                log(`Switching back to the game error (${q}): ${err.message}`);
            }
        }
        log(`Switching back to the game: ${s.appId} (${activated ? 'window activated' : 'no window to activate — the launcher is hidden'})`);
        return { ok: true, activated };
    }

    return { begin, end, activate, publicSession };
}

module.exports = { createLaunchSession, windowQueries };
