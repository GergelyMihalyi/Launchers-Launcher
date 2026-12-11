// @ts-check
'use strict';

// The launch's timings (one domain file of lib/timings.js — require that, not this): the launch state machine, closing a running
// launcher before a launch, the checks before the spawn, the "● RUNNING" poller.

// --- Launch / window-hide state machine (lib/launch/launch-controller.js) ---
// `createLaunchController({ timings })` may override these (the test uses short values).
const LAUNCH_TIMINGS = Object.freeze({
    // In the first ~1.5 s after `spawn`, a blur is not the app taking focus but a notification / KWin OSD
    // during loading — do NOT hide immediately then.
    hideMinMs: 1500,
    // Fallback after `blur`: hide the launcher after this even if no blur arrived.
    hideFallbackMs: 8000,
    // Delay after the `child` 'close'/'error' before bringing the launcher back — when the app had NOT taken the screen yet: the `steam`
    // wrapper (or a client handing over to its running instance) exits while the game is still loading, do not jump in front of it.
    bringToFrontMs: 1500,
    // The same after an app that HAD taken the screen: its exit is the real end, only a short "back to the launcher" beat remains.
    bringToFrontAfterAppMs: 300,
    // A non-zero exit within this = failed launch (toast with the specific reason, see lib/launch/launch-errors.js).
    quickExitMs: 8000,
    // Poll interval + upper bound of the external-PID watcher (switching to an already running launcher).
    externalWatchMs: 1500,
    externalWatchMaxMs: 12 * 60 * 60 * 1000,
    // Controller force close (PS + Select held): after the SIGTERM, this long to exit by itself (save, clean up) before the
    // hard stop (`flatpak kill` / SIGKILL) — lib/launch/force-close.js.
    forceCloseGraceMs: 5000,
});

// Closing an already running launcher before a game launch that needs a fresh one (Heroic + frame generation / MangoHud: the env only
// reaches a NEW Heroic process) — lib/launch/launcher-close.js: SIGTERM, this long to exit, then the hard stop and `…_KILL_MS` more;
// the "is it still running?" poll interval.
const LAUNCHER_CLOSE_GRACE_MS = 6000;
const LAUNCHER_CLOSE_KILL_MS = 3000;
const LAUNCHER_CLOSE_POLL_MS = 300;
// Closing the launcher a game was played through, once the game is over (lib/launch/launcher-after-game.js — RecompLauncher): this long
// after the return first — it books the playtime and copies the save after the game (its `--play` waiter exits on the game's marker,
// BEFORE those); a copy it could not finish is made at its next start.
const LAUNCHER_AFTER_GAME_CLOSE_MS = 10000;

// --- Before the spawn ---
// The one-time probe of the launch scope (lib/launch/launch-scope.js): `systemd-run --version` + one empty scope, each ~10 ms; until it
// answers (or when it fails) launches spawn without a scope.
const LAUNCH_SCOPE_PROBE_TIMEOUT_MS = 5000;
// The starting config written before an emulator's FIRST launch (lib/emu-setup/emu-seeds.js — the BIOS copy included): the launch waits
// for it, so it stays well under the renderer's launch watchdog; on a timeout the emulator starts without it.
const EMU_SEED_TIMEOUT_MS = 15000;
// "Does the game file exist" before a launch (lib/launch/rom-file-check.js, a `test -e` process): instant on a local disk and a live NFS
// server; a NAS waking its disks may take several seconds, a gone server never answers (`hard` mount). Well under the renderer's
// launch watchdog, together with EMU_SEED_TIMEOUT_MS.
const ROM_CHECK_TIMEOUT_MS = 12000;
// What is at a game's path for the details view (lib/launch/rom-file-check.js `romFileInfo`, a `stat` process): the view waits for it,
// so a sleeping NAS shows "not responding" after this instead of holding the view.
const ROM_INFO_TIMEOUT_MS = 3000;
// The game folder looked at / made out of process (lib/emu-setup/rom-root-probe.js: one `sh` for its system folders, one `mkdir -p`):
// the Settings checklist and the folder choice wait for it; under EMU_SEED_TIMEOUT_MS (a first launch's starting config uses it too).
const ROM_DIR_PROBE_TIMEOUT_MS = 8000;

// --- "● RUNNING" poller (lib/launch/running-poll.js) ---
// While the launcher window is in front (not during the screensaver — it pauses): `flatpak ps` + the /proc process names a round, ~15 ms
// CPU (measured 2026-12-08; docs/dev/history.md has the earlier `ps` spawn). A launch never relies on
// it (`launch-app` checks the launcher itself), only the badge can lag this much; showing the window refreshes at once.
const RUNNING_POLL_MS = 10000;

module.exports = {
    LAUNCH_TIMINGS, LAUNCHER_CLOSE_GRACE_MS, LAUNCHER_CLOSE_KILL_MS, LAUNCHER_CLOSE_POLL_MS, LAUNCHER_AFTER_GAME_CLOSE_MS, EMU_SEED_TIMEOUT_MS,
    ROM_CHECK_TIMEOUT_MS,
    ROM_INFO_TIMEOUT_MS, ROM_DIR_PROBE_TIMEOUT_MS, RUNNING_POLL_MS, LAUNCH_SCOPE_PROBE_TIMEOUT_MS,
};
