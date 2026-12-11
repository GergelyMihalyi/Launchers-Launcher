// @ts-check
'use strict';

// Orchestrates the TV-mode exit (hold Circle 5 s) — the launcher runs as the desktop user, so the monitor/audio restore happens
// directly here, without sudo or a shell script. No `BrowserWindow` reference.

const { parseSinks } = require('./audio-parse.js');
const { execFileAsync, PACTL_OPTS, withTimeout, toLogger } = require('../exec.js');
const {
    TV_EXIT_STEP_TIMEOUT_MS, TV_EXIT_SINK_POLL_MS, TV_EXIT_SINK_POLL_TRIES, TV_EXIT_SINK_POLL_BUDGET_MS,
} = require('../timings.js');
const displays = require('./displays.js');
const audio = require('./audio.js');

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Pure decision: which sink to switch to, from the saved `desktop.sink` + the `pactl list sinks` output. Exact NAME match (on the
// `parseSinks` list — not a substring: a saved `…extra2` must not "find itself" in an `…extra20` sink) → that one; missing + another
// sink starts with the prefix without trailing digits (>= 12 characters, so it is not too generic) → that one; otherwise `null`
// (no-op). The prefix fallback NEVER gives `current` — the default sink at exit, i.e. the TV-mode sink being left: the `extraN`
// suffix names a connector, so the TV's HDMI sink on the same GPU shares the desktop monitor's prefix (live log, 2026-11).
function resolveDesktopSink(saved, sinksOutput, current = null) {
    if (!saved || typeof saved !== 'string') return null;
    const names = parseSinks(sinksOutput).map((s) => s.name);
    if (names.includes(saved)) return saved;
    const prefix = saved.replace(/\d+$/, '');
    if (prefix === saved || prefix.length < 12) return null;
    return names.find((n) => n.startsWith(prefix) && n !== current) || null;
}

// `pactl list sinks` output, or null on a pactl error.
async function listSinksOutput() {
    try { return (await execFileAsync('pactl', ['list', 'sinks'], PACTL_OPTS)).stdout; } catch (err) { return null; }
}

// Restores the desktop audio output when LEAVING TV mode. The ONLY source is `desktop.sink` of the `display` config key
// (`captureDesktopSnapshot()` records the real default sink at startup). **No hard-coded sink-name fallback** — without `desktop.sink`
// this is a logged no-op, exactly like the monitor branch (`displays.restoreMonitors`).
//
// The desktop sink is often the desktop monitor's OWN HDMI/DP audio, which only comes back once the monitor step (running in parallel)
// has enabled that monitor again → the exact saved name is re-checked every `intervalMs`, `tries` times. Only then the prefix fallback
// of `resolveDesktopSink` (the name's number may have shifted), never onto the sink being left. The poll ends by `budgetMs` (monotonic,
// from the start) even with tries left: the step's own time limit must leave room for the switch. `opts`: `intervalMs`/`tries`/
// `budgetMs`/`sleep`/`now` (tests).
async function restoreDesktopAudio(log, opts = {}) {
    const emit = toLogger(log);
    const {
        intervalMs = TV_EXIT_SINK_POLL_MS, tries = TV_EXIT_SINK_POLL_TRIES, budgetMs = TV_EXIT_SINK_POLL_BUDGET_MS, sleep = defaultSleep,
        now = () => performance.now(),
    } = opts;
    const deadline = now() + budgetMs;
    const { desktop } = displays.readDisplayConfig();
    const saved = desktop && typeof desktop.sink === 'string' && desktop.sink ? desktop.sink : null;
    if (!saved) {
        emit('TV mode exit (audio): no desktop.sink profile — skipped');
        return null;
    }

    const current = await execFileAsync('pactl', ['get-default-sink'], PACTL_OPTS).then((r) => r.stdout.trim(), () => null);
    let output = null;
    for (let i = 0; i < tries; i++) {
        if (i > 0) {
            if (now() + intervalMs > deadline) break;
            await sleep(intervalMs);
        }
        const next = await listSinksOutput();
        if (next === null) continue;
        output = next;
        if (parseSinks(output).some((s) => s.name === saved)) break;
    }
    // pactl failed every time → keep `saved`, try to apply it
    const target = output === null ? saved : resolveDesktopSink(saved, output, current);
    if (!target) {
        emit(`TV mode exit (audio): the saved sink (${saved}) is not in the list — skipped`);
        return null;
    }
    if (target !== saved) emit(`TV mode exit (audio): the saved sink (${saved}) is gone → ${target}`);
    await audio.setAudioSink(target);
    return target;
}

// The 2 steps (monitor / audio) are independent, best effort - none failing blocks the other, and a stuck command does not block the
// exit. `log` for logging errors (optional); the caller quits after this — the controller disconnect is that quit's (the `disconnectOnExit`
// pref, lib/bluetooth/quit-disconnect.js), like every other user quit's.
async function exitTvModeCleanup(log) {
    const emit = toLogger(log);
    const results = await Promise.allSettled([
        withTimeout(displays.restoreMonitors(emit), TV_EXIT_STEP_TIMEOUT_MS, 'monitor'),
        withTimeout(restoreDesktopAudio(emit), TV_EXIT_STEP_TIMEOUT_MS, 'audio'),
    ]);
    const labels = ['monitor', 'audio'];
    results.forEach((r, i) => {
        if (r.status === 'rejected') {
            emit(`TV mode exit (${labels[i]}) error: ${r.reason}`);
        }
    });
}

module.exports = { resolveDesktopSink, restoreDesktopAudio, exitTvModeCleanup };
