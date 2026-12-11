// @ts-check
'use strict';

// The timings of the background work and the app's health (one domain file of lib/timings.js — require that, not this): save
// backups, the launcher list's undo / recheck, the startup scheduling, the scan worker, the error policy, diagnostics, the renderer's health.

// --- Game save backups (lib/saves/save-backup.js, lib/ipc/saves-ipc.js) ---
// The tar archive of game saves (lib/saves/save-backup.js) — raise it for a slow / USB target drive.
const SAVE_BACKUP_TIMEOUT_MS = 10 * 60 * 1000;
// Automatic save backup (lib/ipc/saves-ipc.js `autoBackup`): minimum gap between two backups in "after game" /
// "daily" mode, the delay of the startup attempt (must not compete with the startup), and the post-game delay
// (the disk load must not coincide with the picture switch after the launcher returns).
const SAVE_AUTO_AFTER_GAME_MIN_MS = 60 * 60 * 1000;
const SAVE_AUTO_DAILY_MIN_MS = 24 * 60 * 60 * 1000;
const SAVE_AUTO_STARTUP_DELAY_MS = 2 * 60 * 1000;
const SAVE_AUTO_AFTER_GAME_DELAY_MS = 30 * 1000;
// The backup folder's listing (it may sit on a `hard` NFS mount: a NAS that is off never answers) — a caller waits this long; the
// listing itself stays the one shared request until it settles (lib/ipc/saves-ipc.js `listBackups`).
const SAVE_BACKUP_LIST_TIMEOUT_MS = 10 * 1000;

// --- Sleep timer (lib/system-power.js) ---
// It runs on the wall clock (a suspend stops the monotonic one), checked every TICK; the warning push this long before the end; a
// deadline passed more than LATE ago was slept through (the timer ends without a suspend).
const SLEEP_TIMER_TICK_MS = 15 * 1000;
const SLEEP_TIMER_WARN_MS = 60 * 1000;
const SLEEP_TIMER_LATE_MS = 2 * 60 * 1000;

// --- Undo of a launcher removal (lib/launcher-list/launcher-trash.js) ---
// How long main keeps the last removed launcher (the renderer's "△ UNDO" toast is shorter); after that its
// imported icon is deleted too and undo is no longer possible.
const LAUNCHER_REMOVE_UNDO_MS = 30000;

// --- Install state of the added launchers (lib/launcher-list/launcher-install-state.js) ---
// A full recheck when the launcher window is shown again, at most this often (a program removed from the desktop meanwhile).
const LAUNCHER_INSTALL_RECHECK_MS = 60000;

// --- Scheduling background work at startup / on return (main.js) ---
// Delay of the Games cache warmup after the window has loaded: the first paint / card render must not
// compete with the scans.
const GAMES_WARMUP_START_DELAY_MS = 2000;
// After returning from a game/app (after `bringToFront`), this much pause before the targeted rewarm.
const GAMES_WARMUP_RETURN_DELAY_MS = 1500;
// A warmup due while a game is starting / running waits for its end, checked this often (its scans would compete with the game).
const GAMES_WARMUP_BUSY_RETRY_MS = 30000;
// First refresh of the derived "recently played" sources updated in the background — the first
// `get-launchers` response + the first card paint go out first.
const DERIVED_RECENT_REFRESH_DELAY_MS = 600;

// --- Background scans (lib/scan/scan-pool.js, lib/games/games-warmup.js) ---
// Upper bound of a scan request (lib/scan/scan-pool.js) from submission (queue wait included). melonDS takes ~13 s cold on
// NFS — this is well above that; on expiry the scan child process is killed (a read stuck on an unreachable network
// folder must not hold the lists forever), and the requests queued behind it get a fresh limit in a new child.
const SCAN_JOB_TIMEOUT_MS = 90000;
// A source whose scan timed out fails at once for this long (a sleeping NAS would cost every warm-up the full limit again).
const SCAN_SOURCE_PAUSE_MS = 5 * 60000;
// Upper bound of ONE warmup step (above the scan limit, so that one fires first).
const GAMES_WARMUP_STEP_TIMEOUT_MS = 120000;
// After `MAX_RESPAWNS` consecutive scan-process deaths, NO new one starts for this long (requests
// fail immediately), then a fresh attempt.
const SCAN_WORKER_COOLDOWN_MS = 60000;
// With no request for this long the scan process is stopped (its V8 heap + the loaded library modules are freed — it would otherwise
// live through every game session); the next scan starts a fresh one. Its metadata cache is on disk after every scan.
const SCAN_WORKER_IDLE_MS = 60000;
// DuckStation's ~5 MB `gamedb.yaml` text + its key index (lib/games/metadata/ps-gamedb-metadata.js) is dropped after this long unused —
// the details view and the filter's facets build use it in bursts; the next use reads it again (~10 ms).
const PS_GAMEDB_IDLE_DROP_MS = 2 * 60000;

// --- Error policy (lib/startup/fatal-policy.js, bootstrap.js) ---
// For this long after the renderer's first load an `unhandledRejection` is still fatal (startup window — the
// self-update rollback makes sense here); after that it is only logged + counted.
const STARTUP_FATAL_GRACE_MS = 30000;

// --- Diagnostics ---
// The periodic `[resources]` log line (lib/log/resource-log.js): CPU / memory per Electron process type + the external commands spawned
// in the interval. Hourly — a trend over a session in the log, not a monitor.
const RESOURCE_LOG_INTERVAL_MS = 60 * 60000;
// Reading the files install.sh copied out of the repo + their sources (lib/update/installed-copies-check.js, `get-app-info`): local,
// small files — the limit only guards a home folder on a stalled network mount.
const INSTALLED_COPIES_CHECK_TIMEOUT_MS = 5000;
// --- Renderer health (lib/startup/renderer-start-check.js, lib/window/renderer-watchdog.js) ---
// The UI must report `launchersRendered` within this, counted from the later of the window reveal and the last page load — else the
// self-update rollback / one page reload. Generous: a normal start renders well under a second after the reveal.
const RENDERER_START_TIMEOUT_MS = 30000;
// No `renderer-heartbeat` (the renderer's input loop sends one every 5 s, renderer/heartbeat.js) for this long → the one-shot probe below.
const RENDERER_HEARTBEAT_TIMEOUT_MS = 30000;
// The probe (`executeJavaScript`): no answer within this = the renderer's main thread hangs; inside it, this long to wait for one frame
// (none = the compositor stopped drawing the window: the rAF-driven input loop is paused, not hung).
const RENDERER_PROBE_TIMEOUT_MS = 5000;
const RENDERER_PROBE_FRAME_WAIT_MS = 1000;

module.exports = {
    SAVE_BACKUP_TIMEOUT_MS, SAVE_AUTO_AFTER_GAME_MIN_MS, SAVE_AUTO_DAILY_MIN_MS, SAVE_AUTO_STARTUP_DELAY_MS, SAVE_AUTO_AFTER_GAME_DELAY_MS,
    SAVE_BACKUP_LIST_TIMEOUT_MS, SLEEP_TIMER_TICK_MS, SLEEP_TIMER_WARN_MS, SLEEP_TIMER_LATE_MS,
    LAUNCHER_REMOVE_UNDO_MS, LAUNCHER_INSTALL_RECHECK_MS, GAMES_WARMUP_START_DELAY_MS, GAMES_WARMUP_RETURN_DELAY_MS,
    GAMES_WARMUP_BUSY_RETRY_MS,
    DERIVED_RECENT_REFRESH_DELAY_MS, SCAN_JOB_TIMEOUT_MS, SCAN_SOURCE_PAUSE_MS, GAMES_WARMUP_STEP_TIMEOUT_MS, SCAN_WORKER_COOLDOWN_MS,
    SCAN_WORKER_IDLE_MS, PS_GAMEDB_IDLE_DROP_MS, STARTUP_FATAL_GRACE_MS, RESOURCE_LOG_INTERVAL_MS, INSTALLED_COPIES_CHECK_TIMEOUT_MS, RENDERER_START_TIMEOUT_MS,
    RENDERER_HEARTBEAT_TIMEOUT_MS, RENDERER_PROBE_TIMEOUT_MS, RENDERER_PROBE_FRAME_WAIT_MS,
};
