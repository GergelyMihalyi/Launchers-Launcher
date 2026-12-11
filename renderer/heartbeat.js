// The renderer's heartbeat to main's hang watchdog (lib/window/renderer-watchdog.js): `renderer-heartbeat` `{ idle, hidden }` at most every
// `RENDERER_HEARTBEAT_MS`, sent FROM the input loop (`pollGamepad` → `heartbeatTick()` every tick, a timestamp compare) — so it proves the
// input loop alive, not only the event loop — and at once on a visibility change / the screensaver coming up or going (`sendHeartbeat()`).
// `idle` = the screensaver is up, `hidden` = `document.hidden` (main disarms the watchdog meanwhile: a hidden page's rAF loop is paused).
// Background: docs/dev/renderer/input.md#heartbeat

import { screensaverVisible } from './home/idle.js';

// Main's timeout (`RENDERER_HEARTBEAT_TIMEOUT_MS`, 30 s) is several of these (test/contracts/timings.test.js).
export const RENDERER_HEARTBEAT_MS = 5000;

let lastBeatAt = -Infinity;

/** Pure: is a beat due (`performance.now()` ms). */
export function heartbeatDue(nowMs, lastMs, intervalMs = RENDERER_HEARTBEAT_MS) {
    return nowMs - lastMs >= intervalMs;
}

export function sendHeartbeat() {
    lastBeatAt = performance.now();
    window.launcher.rendererHeartbeat({ idle: screensaverVisible(), hidden: document.hidden });
}

// Every input-loop tick (renderer/gamepad.js `pollGamepad`, the parked branch too).
export function heartbeatTick() {
    if (heartbeatDue(performance.now(), lastBeatAt)) sendHeartbeat();
}
