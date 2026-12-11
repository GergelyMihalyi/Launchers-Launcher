// @ts-check
'use strict';

// The record of the one game/app session launched from the launcher: its playtime (measured on the monotonic clock, booked when the
// session ends) and the running game the home screen offers as "▶ Back to the game" (`active-session` push, window activation on resume).
// The state machine (lib/launch/launch-controller.js) opens it on a real `spawn` / a successful `switchToRunning` and closes it in
// `bringToFront()` (lib/launch/launch-return.js) — every exit path — so the measurement is always closed.
// Background: docs/dev/launching.md#cancel-resume-session-summary

const { flatpakRunAppId } = require('../flatpak/flatpak-parse.js');
const { parseGameKey } = require('../../shared/game-key.js');

// Queries tried for activating the game's window: the configured WM match, the game name, the flatpak app id or the command name. The
// name comes from `meta`, or — for the sources without one (Steam, RetroArch, PCSX2, RPCS3 … — "recently played" derived at read time) —
// from the launch payload's shown name (`spawnGame`'s `extra.name`). It goes BEFORE the app id: an emulator with a main window next to
// the game's (RPCS3 runs with its GUI) matches the app id with both, the game's caption carries the title.
function windowQueries(cmd, args, meta, name) {
    const q = [];
    if (meta && meta.wmMatch) q.push(String(meta.wmMatch));
    const gameName = (meta && meta.name) || name;
    if (gameName) q.push(String(gameName));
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
 * @param {(query: string, opts?: { captionOnly?: boolean }) => Promise<boolean>} deps.activateWindow KWin WindowsRunner
 * @param {(msg: string) => void} deps.log
 * @param {ReturnType<typeof import('./session-handoff.js').createSessionHandoff> | null} [deps.handoff] the session handed over to a
 *   restarted launcher (./session-handoff.js): saved at `begin` with a PID, removed at `end`
 */
function createLaunchSession(deps) {
    const { now, recordUsageDuration, todayPlaytimeMs, sendToRenderer, activateWindow, log, handoff = null } = deps;

    // One launch sequence is active at a time (the launcher hides, one game runs), so one pair is enough. Only `begin()` sets it — not the
    // error branch (where 'spawn' never fired), so there is no false measurement.
    let sessionAppId = null;
    let sessionStartedAt = 0;

    // The running game ("▶ Back to the game"): after sleep / Alt-Tab the launcher may come to the front while the game is alive — the home
    // screen's Continue bar then shows a "BACK" item. Changes go out as an `active-session` push.
    /** @type {{ appId: string, name: string, gameName: string|null, cover: string|null, queries: string[] } | null} */
    let activeSession = null;

    function publicSession() {
        return activeSession ? { appId: activeSession.appId, name: activeSession.name, cover: activeSession.cover } : null;
    }

    // `name`: the launch payload's shown name (`extra.name`) — the "BACK" tile's label and a window query where `meta` has none. `pid`: the
    // watched process (the handoff to a restarted launcher needs it); a taken-over session (lib/launch/session-handoff.js) also brings its
    // length so far (`elapsedMs`) and its original start stamp (`startedNs`).
    /**
     * @param {string} appId @param {string} cmd @param {string[]} args @param {any} meta @param {string} [name]
     * @param {{ pid?: number|null, elapsedMs?: number, startedNs?: string|null }} [opts]
     */
    function begin(appId, cmd, args, meta, name, { pid = null, elapsedMs = 0, startedNs = null } = {}) {
        sessionAppId = appId;
        sessionStartedAt = now() - elapsedMs;
        const gameName = (meta && meta.name) || name;
        activeSession = {
            appId, name: gameName ? String(gameName) : appId, gameName: gameName ? String(gameName) : null, cover: (meta && meta.cover) || null,
            queries: windowQueries(cmd, args, meta, name),
        };
        sendToRenderer('active-session', publicSession());
        if (handoff && pid) handoff.save({ appId, pid, cmd, args, meta, name, startedNs });
    }

    // Books the playtime and closes the running game. `closedAppId` = the session's appId (null when none was open: a spawn error /
    // watchdog timeout — then nothing derived can have changed); `summary` = `{ appId, sessionMs, name, totalMs, todayMs }`, the `app-closed`
    // payload (the renderer's session summary toast), or null.
    function end() {
        const closedAppId = sessionAppId;
        let summary = null;
        if (sessionAppId) {
            const sessionMs = now() - sessionStartedAt;
            let totalMs = null;
            try { totalMs = recordUsageDuration(sessionAppId, sessionMs); } catch (err) { /* best effort */ }
            let todayMs = null;
            try { todayMs = todayPlaytimeMs(); } catch (err) { /* best effort */ }
            summary = {
                appId: sessionAppId, sessionMs, name: activeSession ? activeSession.name : null,
                totalMs: typeof totalMs === 'number' ? totalMs : null, todayMs: typeof todayMs === 'number' ? todayMs : null,
            };
        }
        sessionAppId = null;
        sessionStartedAt = 0;
        if (handoff) handoff.clear();
        if (activeSession) {
            activeSession = null;
            sendToRenderer('active-session', null);
        }
        return { closedAppId, summary };
    }

    // ✕ on the home screen's "BACK" item: activates the running game's window (KDE: KWin; no window activation on GNOME). The caller hides
    // the launcher on `ok`, so the game is visible even without an activated window. `{ ok, activated }`; no session → ok: false.
    // `strict` (the renderer putting a running game back in front on its own, renderer/gamepad.js): only a GAME session (`<source>-game-<id>`
    // — a client's name, "Steam", is in its other windows' captions too), only by its name, only a caption match.
    async function activate({ strict = false } = {}) {
        const s = activeSession;
        if (!s) return { ok: false, activated: false };
        const queries = !strict ? s.queries : (s.gameName && parseGameKey(s.appId) ? [s.gameName] : []);
        let activated = false;
        for (const q of queries) {
            try {
                if (await activateWindow(q, strict ? { captionOnly: true } : undefined)) { activated = true; break; }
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
